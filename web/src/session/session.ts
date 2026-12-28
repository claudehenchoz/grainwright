// SPDX-License-Identifier: GPL-3.0-or-later

import { type Core, isAppError, loadCore } from "./core";
import { cancelled, createWorker, EngineClient, type Opened } from "./engine-client";
import { type FrameJob, FrameRenderer } from "./frames";
import { deepFreeze, equal, History, patched } from "./history";
import { type Candidate, fromFile, fromPaste, fromUrl } from "./import";
import { mapLimited, WorkerPool } from "./pool";
import { Sources } from "./sources";
import type {
  AppError,
  BatchExportOptions,
  Document,
  ExportOptions,
  Frame,
  OpenResult,
  RampOptions,
  Recipe,
  RenderedFrame,
  RGB,
  SessionEvent,
  SessionState,
  SourceRef,
} from "./types";
import { fileNames, MAX_ZIP_FILES, tooLarge, zip } from "./zip";

/**
 * How long a render may run during a drag before a newer one replaces it. Long
 * enough to finish most photos, so that the whole image follows the drag.
 */
const DRAG_RENDER_MS = 400;

/** Workers for everything about a batch except the selected frame. */
const POOL_SIZE = Math.max(1, Math.min(4, navigator.hardwareConcurrency - 1));

type Batch = Extract<Document, { mode: "batch" }>;
type Options = { createWorker?: () => Worker; poolSize?: number };
type Loaded = { source: SourceRef; blob: Blob };
/** What the main worker shows. */
type View = { source: SourceRef | null; recipe: Recipe; noise: number };

export async function createSession(options: Options = {}): Promise<Session> {
  return new Session(await loadCore(), options);
}

/** Everything about the open image or batch: settings, history, rendering, and files. */
export class Session {
  readonly core: Core;
  #createWorker: () => Worker;
  #listeners = new Set<(event: SessionEvent) => void>();
  #state: SessionState;

  #history: History<Document>;
  #sources = new Sources();
  /** Changes that are shown but not recorded. */
  #preview: Document | null = null;
  /** Not part of the document. Kept while no batch is open, for undo. */
  #selected: string | null = null;
  #lastFrames: readonly Frame[] = [];
  #lastFrameId = 0;

  /** Null after the engine crashed twice on the same document. */
  #client: EngineClient | null;
  #crashedOn: { document: Document; key: string } | null = null;
  /** The image in the worker. */
  #image: { key: string } | null = null;
  /** The image that the worker is opening for the current document. */
  #opening: string | null = null;
  /** What was last rendered, or is being rendered. */
  #shown: { key: string; recipe: Recipe; noise: number } | null = null;
  #rendering = false;
  #renderStarted = 0;
  /** Set while a drag waits for the current render. */
  #postponed: ReturnType<typeof setTimeout> | undefined;
  #error: AppError | null = null;
  #palette: RGB[] | null = null;
  /** What is known about files opened before, by `fileKey`. */
  #opened = new Map<string, Opened>();

  /** Aborted when the session ends. */
  #lifetime = new AbortController();
  #importing: AbortController | null = null;
  /** The import that is using the worker, which then has no image to render. */
  #importOpening: AbortController | null = null;
  /** The end of the last import into a batch. */
  #lastAdding: Promise<unknown> = Promise.resolve();
  #pasted = 0;
  #exports = new AbortController();
  #waiting: (() => void)[] = [];

  #pool: WorkerPool;
  #frames: FrameRenderer;
  /** The work for the applied settings, remade when either part changes. */
  #jobs: { frames: readonly Frame[]; applied: Recipe; jobs: FrameJob[] } | null = null;
  /** Short numbers for applied recipes. */
  #recipeIds = new Map<string, number>();

  constructor(core: Core, options: Options = {}) {
    this.core = core;
    this.#createWorker = options.createWorker ?? createWorker;
    this.#history = new History<Document>(
      deepFreeze({ mode: "single", source: null, recipe: core.defaultRecipe }),
    );
    this.#client = this.#newClient();
    const size = options.poolSize ?? POOL_SIZE;
    this.#pool = new WorkerPool(core.module, this.#createWorker, { size });
    this.#frames = new FrameRenderer(this.#pool, (key) => this.#frameFinished(key));
    this.#state = this.#snapshot();
  }

  get state(): SessionState {
    return this.#state;
  }

  /** Returns a function that stops the events. */
  subscribe(listener: (event: SessionEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Stops all work. The session cannot be used afterwards. */
  dispose() {
    this.#listeners.clear();
    clearTimeout(this.#postponed);
    this.#lifetime.abort();
    this.#importing?.abort();
    this.cancelExport();
    this.#client?.dispose();
    this.#pool.dispose();
  }

  // Import. Starting another import rejects an unfinished one as `cancelled`. In
  // a batch, they are queued instead, and add all their images at the end.

  /** Opens the first file that can be read, or adds all of them to a batch. */
  openFiles(files: File[]): Promise<OpenResult> {
    return this.#import(
      files.map((file) => fromFile(file)),
      files,
    );
  }

  openUrl(url: string): Promise<OpenResult> {
    return this.#import([fromUrl(url)]);
  }

  /** Must be called directly in the paste event. */
  openPaste(data: DataTransfer): Promise<OpenResult> {
    const name = `pasted-${this.#pasted + 1}`;
    const candidate = fromPaste(data, name);
    if (candidate?.name === name) this.#pasted++;
    if (candidate) return this.#import([candidate]);
    const error: AppError = {
      code: "no_image_in_paste",
      message: "The clipboard does not contain an image or an image address.",
    };
    const failed = [{ name: "", error }];
    return Promise.resolve({ opened: 0, notOpened: [], animationFrames: 1, failed });
  }

  // Batch. All of these except selecting a frame can be undone, and record any
  // active preview. They throw if there is no batch.

  /** Turns the open image and these files into a batch. */
  startBatch(files: File[] = []): Promise<OpenResult> {
    const document = this.#document;
    if (document.mode === "batch") throw new Error("a batch is already open");
    if (!document.source && files.length === 0) throw new Error("a batch needs an image");
    return this.#runImport(async (signal) => {
      const { loaded, failed } = await this.#load(files.map((file) => fromFile(file)), signal);
      for (;;) {
        const before = this.#document;
        if (before.mode === "batch") throw cancelled;
        const { source } = before;
        const first = source
          ? await this.#expand({ source, blob: this.#sources.get(source.id) }, signal)
          : [];
        // It may have been changed in the meantime.
        const now = this.#document;
        if (now.mode === "batch" || now.source !== source) continue;
        const all = [...first, ...loaded];
        if (all.length > 0) {
          const frames = this.#newFrames(all);
          this.#selected = frames[0]!.id;
          this.#recordAll({ mode: "batch", frames, recipe: now.recipe, applied: null }, all);
        }
        return { opened: all.length, notOpened: [], animationFrames: 1, failed };
      }
    });
  }

  /** Keeps only the selected frame. */
  leaveBatch() {
    const { source, recipe } = this.#view(this.#batch);
    this.#change({ mode: "single", source, recipe });
  }

  selectFrame(id: string) {
    if (!this.#batch.frames.some((frame) => frame.id === id)) throw new Error(`no frame ${id}`);
    this.#selected = id;
    this.#update();
  }

  /** At least one frame must be left. */
  removeFrames(ids: string[]) {
    const { frames } = this.#batch;
    const removed = new Set(ids);
    const left = frames.filter((frame) => !removed.has(frame.id));
    if (left.length === 0) throw new Error("the last frame cannot be removed");
    if (left.length < frames.length) this.#change({ ...this.#batch, frames: left });
  }

  /** Moves frames together, so that the first of them ends up at `toIndex`. */
  moveFrames(ids: string[], toIndex: number) {
    const { frames } = this.#batch;
    const moved = new Set(ids);
    const others = frames.filter((frame) => !moved.has(frame.id));
    const at = Math.max(0, Math.min(toIndex, others.length));
    const group = frames.filter((frame) => moved.has(frame.id));
    this.#change({ ...this.#batch, frames: others.toSpliced(at, 0, ...group) });
  }

  /** Uses the current settings for all frames, and tries failed ones again. */
  applyToBatch() {
    const batch = this.#batch;
    this.#frames.forgetErrors();
    this.#change({ ...batch, applied: batch.recipe });
  }

  // Edit. Invalid settings are returned as an error and change nothing.

  /** Shows a change without recording it. Several add up. */
  preview(patch: Partial<Recipe>): AppError | null {
    const error = this.#edit(patch);
    if (!error) this.#update();
    return error;
  }

  /** Records what is shown as one step. */
  commit() {
    const document = this.#preview;
    this.#preview = null;
    if (document) this.#record(document);
    this.#update();
  }

  cancelPreview() {
    this.#preview = null;
    this.#update();
  }

  /** Changes and records in one step, including any active preview. */
  apply(patch: Partial<Recipe>): AppError | null {
    const error = this.#edit(patch);
    if (!error) this.commit();
    return error;
  }

  /** For all frames when in a batch. */
  setApplyExif(on: boolean) {
    const document = this.#document;
    const turned = <T extends SourceRef | null>(source: T) => source && { ...source, applyExif: on };
    if (document.mode === "batch") {
      const frames = document.frames.map(({ id, source }) => ({ id, source: turned(source) }));
      this.#change({ ...document, frames });
    } else this.#change({ ...document, source: turned(document.source) });
  }

  /** Cancels an active preview, or goes back one step. */
  undo() {
    if (this.#preview) this.#preview = null;
    else this.#history.undo();
    this.#update();
  }

  redo() {
    this.#preview = null;
    this.#history.redo();
    this.#update();
  }

  // Output

  /** Writes the image shown with its recorded settings, without any preview. */
  async export(options: ExportOptions): Promise<Blob> {
    const { signal } = this.#exports;
    const { source, recipe, noise } = this.#view(this.#history.current);
    const client = await this.#clientWith(source, signal);
    return client.export(recipe, options, { frame: noise, signal });
  }

  /**
   * Writes all frames with the applied settings, as a ZIP or an animated GIF.
   * Errors name the frames that caused them.
   */
  async exportBatch(options: BatchExportOptions): Promise<Blob> {
    const { signal } = this.#exports;
    const { frames, recipe, applied } = this.#batch;
    if (!applied || !equal(recipe, applied)) throw notApplied;
    const jobs = this.#frameJobs(frames, applied);
    // Stops the remaining work if anything fails.
    const work = new AbortController();
    const running = AbortSignal.any([signal, work.signal]);
    const progress = this.#progress("export", frames.length);
    const failure = (index: number) => (error: unknown) => {
      if (!isAppError(error) || error.code === "cancelled") throw error;
      const { id, source } = frames[index]!;
      const message = `Frame ${index + 1}, ${source.name}: ${error.message}`;
      throw { ...error, message, frames: [id] } satisfies AppError;
    };
    try {
      if (options.output === "animation") {
        const delays = this.#delays(frames, options);
        await this.#checkSizes(frames, jobs, running);
        return await this.#exportAnimation(jobs, delays, options.plays, applied, {
          signal: running,
          progress,
          failure,
        });
      }

      if (frames.length > MAX_ZIP_FILES) throw tooLarge;
      const { image } = options;
      const names = fileNames(frames, image.format);
      const files = await mapLimited(jobs, this.#pool.size, async (job, i) => {
        try {
          const rendered = await this.#frames.get(job, running);
          const { upscale } = applied;
          const cost = rendered.indices.length * upscale * upscale;
          const encoded = await this.#pool.run<"encode">(
            { type: "encode", rendered, upscale, options: image },
            { cost, urgent: true, signal: running },
          );
          progress();
          return { name: names[i]!, ...encoded };
        } catch (error) {
          return failure(i)(error);
        }
      });
      return zip(files);
    } finally {
      work.abort();
    }
  }

  cancelExport() {
    this.#exports.abort();
    this.#exports = new AbortController();
    this.#wake();
  }

  /** The image or a frame, after resizing and before any other change. */
  async renderSource(frameId = this.state.selectedFrameId): Promise<ImageData> {
    const { source, recipe } = this.#view(this.#document);
    if (frameId === this.state.selectedFrameId) {
      return (await this.#clientWith(source)).source(recipe);
    }
    return this.#still(this.#frame(frameId!), { recipe });
  }

  /** A frame with the applied settings. */
  async renderFrame(id: string): Promise<ImageData> {
    const { frames, applied } = this.#batch;
    if (!applied) throw notApplied;
    const job = this.#frameJobs(frames, applied)[frames.indexOf(this.#frame(id))]!;
    const rendered = await this.#frames.get(job);
    return this.#pool.run<"compose">({ type: "compose", rendered }, { urgent: true });
  }

  /** A frame before any change, made smaller to fit into a square. */
  async renderThumbnail(
    frameId: string,
    maxSize: number,
    signal?: AbortSignal,
  ): Promise<ImageData> {
    return this.#still(this.#frame(frameId), { max: maxSize }, signal);
  }

  /** A dithered black-to-white ramp. */
  async renderRamp(options: RampOptions): Promise<ImageData> {
    if (!this.#client) throw this.#error;
    return this.#client.ramp(options);
  }

  // Internal

  get #document(): Document {
    return this.#preview ?? this.#history.current;
  }

  get #batch(): Batch {
    const document = this.#document;
    if (document.mode !== "batch") throw new Error("no batch is open");
    return document;
  }

  #frame(id: string): Frame {
    const frame = this.#batch.frames.find((other) => other.id === id);
    if (!frame) throw new Error(`no frame ${id}`);
    return frame;
  }

  #view(document: Document): View {
    const { recipe } = document;
    if (document.mode === "single") return { source: document.source, recipe, noise: 0 };
    const index = document.frames.findIndex((frame) => frame.id === this.#selected);
    // The first one is only needed while a selected frame has just gone.
    const at = Math.max(index, 0);
    return { source: document.frames[at]!.source, recipe, noise: noiseOf(recipe, at) };
  }

  #edit(patch: Partial<Recipe>): AppError | null {
    const document = this.#document;
    const recipe = patched(document.recipe, patch);
    try {
      this.core.checkRecipe(recipe, this.#sourceSize() ?? { width: 1, height: 1 });
    } catch (error) {
      if (isAppError(error)) return error;
      throw error;
    }
    if (recipe !== document.recipe) this.#preview = deepFreeze({ ...document, recipe });
    return null;
  }

  /** Records a new document, which must not need new files. */
  #change(document: Document) {
    this.#preview = deepFreeze(document);
    this.commit();
  }

  #recordAll(document: Document, loaded: Loaded[]) {
    this.#preview = null;
    this.#record(deepFreeze(document), new Map(loaded.map((l) => [l.source.id, l.blob])));
  }

  #record(document: Document, blobs = new Map<string, Blob>()) {
    if (equal(document, this.#history.current)) return;
    // Before releasing any, so that a file in use is never dropped.
    for (const id of sourceIds(document)) {
      this.#sources.retain(id, blobs.get(id) ?? this.#sources.get(id));
    }
    for (const dropped of this.#history.record(document)) {
      for (const id of sourceIds(dropped)) this.#sources.release(id);
    }
  }

  #import(candidates: Candidate[], files: File[] = []): Promise<OpenResult> {
    if (this.#document.mode === "batch") return this.#addFrames(candidates);
    return this.#runImport(async (signal, controller) => {
      const failed: OpenResult["failed"] = [];
      for (const [i, { name, load }] of candidates.entries()) {
        try {
          const { id, blob } = await Sources.read(await load(signal));
          signal.throwIfAborted();
          const source = { id, name, animationFrame: 0, delayCs: null, applyExif: true };
          const { delays } = await this.#openImport(source, blob, controller);
          signal.throwIfAborted();
          // Such as after redoing the start of a batch.
          if (this.#document.mode === "batch") throw cancelled;
          const resize = { width: null, height: null };
          const recipe = patched(this.#document.recipe, { resize });
          this.#recordAll({ mode: "single", source, recipe }, [{ source, blob }]);
          const animationFrames = Math.max(delays.length, 1);
          return { opened: 1, notOpened: files.slice(i + 1), animationFrames, failed };
        } catch (error) {
          if (signal.aborted || error === cancelled) throw cancelled;
          failed.push({ name, error: isAppError(error) ? error : unreadable });
        }
      }
      return { opened: 0, notOpened: [], animationFrames: 1, failed };
    });
  }

  /** Runs an import that replaces any other. */
  async #runImport<T>(
    run: (signal: AbortSignal, controller: AbortController) => Promise<T>,
  ): Promise<T> {
    this.#importing?.abort();
    const controller = new AbortController();
    this.#importing = controller;
    this.#update();
    try {
      return await run(controller.signal, controller);
    } catch (error) {
      throw controller.signal.aborted ? cancelled : error;
    } finally {
      if (this.#importing === controller) this.#importing = null;
      this.#update();
    }
  }

  #addFrames(candidates: Candidate[]): Promise<OpenResult> {
    const { signal } = this.#lifetime;
    const adding = this.#lastAdding.then(async () => {
      const { loaded, failed } = await this.#load(candidates, signal);
      const document = this.#document;
      if (document.mode !== "batch") throw cancelled;
      if (loaded.length > 0) {
        const frames = [...document.frames, ...this.#newFrames(loaded)];
        this.#recordAll({ ...document, frames }, loaded);
        this.#update();
      }
      return { opened: loaded.length, notOpened: [], animationFrames: 1, failed };
    });
    this.#lastAdding = adding.catch(() => {});
    return adding;
  }

  #newFrames(loaded: Loaded[]): Frame[] {
    return loaded.map(({ source }) => ({ id: `frame-${++this.#lastFrameId}`, source }));
  }

  /** Reads images for a batch, with animations as separate frames. */
  async #load(candidates: Candidate[], signal: AbortSignal) {
    const failed: OpenResult["failed"] = [];
    const progress = this.#progress("import", candidates.length);
    const results = await mapLimited(candidates, this.#pool.size, async ({ name, load }) => {
      try {
        const { id, blob } = await Sources.read(await load(signal));
        const source = { id, name, animationFrame: 0, delayCs: null, applyExif: true };
        return await this.#expand({ source, blob }, signal);
      } catch (error) {
        if (signal.aborted) throw cancelled;
        return { name, error: isAppError(error) ? error : unreadable };
      } finally {
        if (!signal.aborted) progress();
      }
    });
    const loaded: Loaded[] = [];
    for (const result of results) {
      if ("error" in result) failed.push(result);
      else loaded.push(...result);
    }
    return { loaded, failed };
  }

  /** Splits an animated GIF into its frames. */
  async #expand({ source, blob }: Loaded, signal: AbortSignal): Promise<Loaded[]> {
    const { delays } = await this.#probe(source, blob, signal);
    if (source.delayCs !== null || delays.length < 2) return [{ source, blob }];
    return delays.map((delayCs, animationFrame) => ({
      source: { ...source, animationFrame, delayCs },
      blob,
    }));
  }

  /** The size and the frames of a file. */
  async #probe(source: SourceRef, blob: Blob, signal: AbortSignal): Promise<Opened> {
    const key = fileKey(source);
    const known = this.#opened.get(key);
    if (known) return known;
    const image = { ...imageRef(source), animationFrame: 0 };
    // Its size is not known yet, so this is a guess for a compressed file.
    const cost = blob.size * 20;
    const opened = await this.#pool.run<"probe">(
      { type: "probe", file: blob, image },
      { cost, urgent: true, signal },
    );
    this.#opened.set(key, opened);
    return opened;
  }

  #still({ source }: Frame, size: { recipe: Recipe } | { max: number }, signal?: AbortSignal) {
    const file = this.#sources.get(source.id);
    return this.#pool.run<"still">(
      { type: "still", file, image: imageRef(source), size },
      { cost: this.#pixels(source) * 8, urgent: true, signal },
    );
  }

  #pixels(source: SourceRef): number {
    // Turning an image does not change the number of its pixels.
    const other = { ...source, applyExif: !source.applyExif };
    const size = this.#opened.get(fileKey(source)) ?? this.#opened.get(fileKey(other));
    return size ? size.width * size.height : 0;
  }

  /** Makes a function that reports one more finished part. */
  #progress(task: "import" | "export", total: number) {
    let done = 0;
    this.#emit({ type: "progress", task, done, total });
    return () => this.#emit({ type: "progress", task, done: ++done, total });
  }

  // Batch output

  #delays(frames: Frame[], options: Extract<BatchExportOptions, { output: "animation" }>) {
    const { timing, plays } = options;
    if (!Number.isInteger(plays) || plays < 0 || plays > 65_535) {
      const message = "The number of repeats must be from 0 to 65,535.";
      throw { code: "invalid_recipe", field: "plays", message } satisfies AppError;
    }
    if (timing !== "source") {
      const delay = this.core.frameDelay(timing.fps);
      return frames.map(() => delay);
    }
    const missing = frames.filter((frame) => frame.source.delayCs === null);
    if (missing.length > 0) {
      const message = "Some frames have no original timing. Choose a frame rate instead.";
      const ids = missing.map((frame) => frame.id);
      throw { code: "missing_frame_delay", message, frames: ids } satisfies AppError;
    }
    return frames.map((frame) => frame.source.delayCs!);
  }

  /** Finds different sizes before anything is rendered. */
  async #checkSizes(frames: Frame[], jobs: FrameJob[], signal: AbortSignal) {
    const sizes = await mapLimited(jobs, this.#pool.size, async ({ source, file, recipe }) => {
      try {
        const opened = await this.#probe(source, file, signal);
        const { width, height } = this.core.checkRecipe(recipe, opened);
        return `${width} x ${height}`;
      } catch (error) {
        // Rendering this frame reports the reason.
        if (signal.aborted || !isAppError(error)) throw error;
        return null;
      }
    });
    const ids = frames.filter((_, i) => sizes[i] && sizes[i] !== sizes[0]).map((f) => f.id);
    if (!sizes[0] || ids.length === 0) return;
    const message =
      `All frames of an animation must have the same size. The first is ${sizes[0]} pixels, and ` +
      `${ids.length} of ${frames.length} are different.`;
    throw { code: "frame_size_mismatch", message, frames: ids } satisfies AppError;
  }

  async #exportAnimation(
    jobs: FrameJob[],
    delays: number[],
    plays: number,
    { upscale }: Recipe,
    { signal, progress, failure }: {
      signal: AbortSignal;
      progress(): void;
      failure(index: number): (error: unknown) => never;
    },
  ): Promise<Blob> {
    // The file is made in one worker, which therefore cannot be replaced.
    const writer = new WorkerPool(this.core.module, this.#createWorker, { size: 1, retries: 0 });
    const ahead: (Promise<RenderedFrame> | null)[] = [];
    try {
      for (const [i, delayCs] of delays.entries()) {
        // Keeps the other workers busy with the next frames.
        while (ahead.length < Math.min(jobs.length, i + this.#pool.size + 1)) {
          const next = this.#frames.get(jobs[ahead.length]!, signal);
          next.catch(() => {}); // Reported when it is needed.
          ahead.push(next);
        }
        try {
          const rendered = await ahead[i]!;
          ahead[i] = null; // So that it does not stay in memory.
          const start = i === 0 ? { plays, upscale } : undefined;
          await writer.run<"animate">({ type: "animate", rendered, delayCs, start }, { signal });
        } catch (error) {
          failure(i)(error);
        }
        progress();
      }
      return (await writer.run<"finish">({ type: "finish" }, { signal })).file;
    } finally {
      writer.dispose();
    }
  }

  // Batch rendering

  #frameJobs(frames: readonly Frame[], applied: Recipe): FrameJob[] {
    if (this.#jobs?.frames === frames && this.#jobs.applied === applied) return this.#jobs.jobs;
    // Upscaling only affects exports.
    const recipe = patched(applied, { upscale: 1 });
    const json = JSON.stringify(recipe);
    const recipeId = this.#recipeIds.get(json) ?? this.#recipeIds.size;
    this.#recipeIds.set(json, recipeId);
    const jobs = frames.map(({ source }, index) => {
      const noise = noiseOf(recipe, index);
      const key = `${recipeId} ${noise} ${imageKey(source)}`;
      const file = this.#sources.get(source.id);
      // The image itself, a changed copy, and the result.
      return { key, file, source, recipe, noise, cost: this.#pixels(source) * 12 };
    });
    this.#jobs = { frames, applied, jobs };
    return jobs;
  }

  /** The work for the open batch, if settings have been applied. */
  #appliedJobs(document = this.#document): FrameJob[] {
    if (document.mode !== "batch" || !document.applied) return [];
    return this.#frameJobs(document.frames, document.applied);
  }

  #frameFinished(key: string) {
    const document = this.#document;
    const jobs = this.#appliedJobs(document);
    const statuses = jobs.map((job) => this.#frames.status(job.key));
    this.#update();
    if (document.mode !== "batch" || !jobs.some((job) => job.key === key)) return;
    for (const [i, job] of jobs.entries()) {
      if (job.key !== key || statuses[i] !== "done") continue;
      this.#emit({ type: "frameRendered", frameId: document.frames[i]!.id });
    }
    const done = statuses.filter((status) => status !== "queued").length;
    this.#emit({ type: "progress", task: "apply", done, total: jobs.length });
  }

  /** Keeps the selection and the background work in line with the document. */
  #updateBatch() {
    const document = this.#document;
    const batch = document.mode === "batch";
    if (batch && document.frames !== this.#lastFrames) {
      this.#selected = nearest(this.#lastFrames, document.frames, this.#selected);
      this.#lastFrames = document.frames;
    }
    if (!batch) this.#frames.dropCache();
    this.#pool.keep = batch;
    const jobs = this.#appliedJobs(document);
    this.#frames.want(jobs.length > 0 ? jobs : NO_JOBS);
  }

  async #openImport(source: SourceRef, blob: Blob, controller: AbortController): Promise<Opened> {
    this.#importOpening = controller;
    this.#opening = null;
    this.#shown = null;
    this.#client ??= this.#newClient();
    try {
      const opened = await this.#client.open(blob, imageRef(source));
      this.#hasOpened(source, opened);
      return opened;
    } finally {
      if (this.#importOpening === controller) this.#importOpening = null;
    }
  }

  #hasOpened(source: SourceRef, opened: Opened) {
    this.#image = { key: imageKey(source) };
    // Only the first frame of an animation comes with the delays of all.
    const key = fileKey(source);
    if (source.animationFrame === 0 || !this.#opened.has(key)) this.#opened.set(key, opened);
  }

  /** Makes the worker show the current document, then reports the new state. */
  #update() {
    this.#updateBatch();
    this.#show();
    const state = this.#snapshot();
    const changed = (Object.keys(state) as (keyof SessionState)[]).some(
      (key) =>
        !Object.is(state[key], this.#state[key]) &&
        // The document is always the recorded one, not just an equal one.
        (key === "document" || !equal(state[key], this.#state[key])),
    );
    if (changed) {
      this.#state = state;
      this.#emit({ type: "state", state });
    }
    this.#wake();
  }

  #show() {
    // When the import is done, this runs again.
    if (this.#importOpening) return;
    const document = this.#document;
    const { source, recipe, noise } = this.#view(document);
    if (!source) {
      this.#client?.stop();
      this.#shown = null;
      this.#opening = null;
      this.#rendering = false;
      this.#error = null;
      this.#palette = null;
      return;
    }
    const key = imageKey(source);
    if (!this.#client) {
      if (document === this.#crashedOn?.document && key === this.#crashedOn.key) return;
      this.#client = this.#newClient();
    }

    if (this.#opening !== null || this.#image?.key !== key) {
      if (this.#opening !== key) void this.#open(source, key);
      return;
    }
    // Upscaling only affects exports.
    const shown = { key, recipe: patched(recipe, { upscale: 1 }), noise };
    if (equal(shown, this.#shown)) return;
    if (this.#postpone(shown)) return;
    this.#renderStarted = performance.now();
    this.#shown = shown;
    this.#rendering = true;
    this.#error = null;
    this.#client.render(recipe, noise);
  }

  /**
   * Lets the current render run a little longer during a drag. Without this, a
   * fast drag would restart rendering forever and never show anything.
   */
  #postpone(next: { key: string; recipe: Recipe }): boolean {
    clearTimeout(this.#postponed);
    const { recipe, key } = this.#shown ?? {};
    // Rows must always have the size that `state` says.
    const sameSize = key === next.key && equal(recipe?.resize, next.recipe.resize);
    if (!this.#preview || !this.#rendering || !sameSize) return false;
    const wait = this.#renderStarted + DRAG_RENDER_MS - performance.now();
    if (wait <= 0) return false;
    // A render that finishes first also continues with the newest settings.
    this.#postponed = setTimeout(() => this.#show(), wait);
    return true;
  }

  /** Opens the image of the current document again, such as after an undo. */
  async #open(source: SourceRef, key: string) {
    const client = this.#client!;
    this.#opening = key;
    this.#image = null;
    this.#shown = null;
    this.#error = null;
    try {
      const opened = await client.open(this.#sources.get(source.id), imageRef(source));
      if (client !== this.#client) return;
      this.#hasOpened(source, opened);
      if (this.#opening !== key) return;
      this.#opening = null;
    } catch (error) {
      // Replaced by a newer image, or already handled as a crash.
      if (this.#opening !== key || client !== this.#client) return;
      if (!isAppError(error) || error.code === "cancelled") return;
      this.#opening = null;
      this.#fail(error);
      return;
    }
    this.#update();
  }

  #newClient(): EngineClient {
    const client: EngineClient = new EngineClient(
      {
        rows: (renderId, y, rows) => this.#emit({ type: "rows", renderId, y, rows }),
        rendered: (renderId, { palette, durationMs }) => {
          this.#rendering = false;
          this.#palette = palette;
          this.#update();
          this.#emit({ type: "rendered", renderId, durationMs });
        },
        error: (id, error) => {
          if (client !== this.#client) return;
          if (id === null) this.#crashed(error);
          else this.#fail(error);
        },
      },
      this.core.module,
      this.#createWorker(),
    );
    return client;
  }

  #fail(error: AppError) {
    this.#rendering = false;
    this.#error = error;
    this.#update();
  }

  /** Starts a new worker, unless this document has already crashed one. */
  #crashed(error: AppError) {
    this.#client = null;
    this.#image = null;
    this.#shown = null;
    this.#opening = null;
    this.#rendering = false;
    const document = this.#document;
    // A file being imported is not part of the document, and is not tried again.
    if (!this.#importOpening) {
      const { source } = this.#view(document);
      const key = source ? imageKey(source) : "";
      if (this.#crashedOn?.document === document && this.#crashedOn.key === key) {
        this.#fail(error);
        return;
      }
      this.#crashedOn = { document, key };
    }
    this.#client = this.#newClient();
    this.#update();
  }

  /** Waits until the worker has this image. */
  async #clientWith(source: SourceRef | null, signal?: AbortSignal): Promise<EngineClient> {
    if (!source) throw new Error("no image is open");
    const key = imageKey(source);
    for (;;) {
      const current = this.#view(this.#document).source;
      if (signal?.aborted || !current || imageKey(current) !== key) throw cancelled;
      if (this.#client && !this.#importOpening && this.#image?.key === key) return this.#client;
      if (this.#state.status === "error") throw this.#error;
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    }
  }

  #wake() {
    for (const resolve of this.#waiting.splice(0)) resolve();
  }

  #sourceSize() {
    const { source } = this.#view(this.#document);
    const opened = source && this.#opened.get(fileKey(source));
    return opened ? { width: opened.width, height: opened.height } : null;
  }

  #snapshot(): SessionState {
    const document = this.#document;
    const sourceSize = this.#sourceSize();
    let checked: ReturnType<Core["checkRecipe"]> | null = null;
    try {
      checked = this.core.checkRecipe(document.recipe, sourceSize ?? { width: 1, height: 1 });
    } catch (error) {
      // Turning the image can make a size invalid. The worker reports it.
      if (!isAppError(error)) throw error;
    }
    return {
      document,
      canUndo: this.#preview !== null || this.#history.canUndo,
      canRedo: this.#history.canRedo,
      ...this.#batchState(document),
      sourceSize,
      outputSize: sourceSize && checked && { width: checked.width, height: checked.height },
      resolvedPalette: this.#palette,
      grayscaleActive: checked?.grayscale ?? false,
      status: this.#status(document),
      error: this.#error,
    };
  }

  #batchState(document: Document) {
    const frameStatus: SessionState["frameStatus"] = {};
    const frameErrors: SessionState["frameErrors"] = {};
    if (document.mode === "single") {
      return { selectedFrameId: null, needsApply: false, frameStatus, frameErrors };
    }
    const jobs = this.#appliedJobs(document);
    for (const [i, { id }] of document.frames.entries()) {
      const key = jobs[i]?.key;
      frameStatus[id] = key === undefined ? "unapplied" : this.#frames.status(key);
      const error = key === undefined ? undefined : this.#frames.error(key);
      if (error) frameErrors[id] = error;
    }
    return {
      selectedFrameId: this.#selected,
      needsApply: !equal(document.recipe, document.applied),
      frameStatus,
      frameErrors,
    };
  }

  #status(document: Document): SessionState["status"] {
    if (this.#importing || this.#importOpening || this.#opening !== null) return "loading";
    if (this.#error) return "error";
    if (!this.#view(document).source) return "empty";
    return this.#rendering ? "rendering" : "ready";
  }

  #emit(event: SessionEvent) {
    for (const listener of [...this.#listeners]) listener(event);
  }
}

const unreadable: AppError = { code: "decode_failed", message: "This file could not be read." };

const notApplied: AppError = {
  code: "batch_not_applied",
  message: "The latest settings have not been applied to all frames yet.",
};

/** Always the same, so that nothing seems to change. */
const NO_JOBS: FrameJob[] = [];

function imageRef({ id, animationFrame, applyExif }: SourceRef) {
  return { id, animationFrame, applyExif };
}

/** Images that look the same in the worker have the same key. */
function imageKey({ id, animationFrame, applyExif }: SourceRef): string {
  return `${id} ${animationFrame} ${applyExif}`;
}

/** Frames of the same animation have the same size. */
function fileKey({ id, applyExif }: SourceRef): string {
  return `${id} ${applyExif}`;
}

/** The files that a document needs. */
function sourceIds(document: Document): Set<string> {
  if (document.mode === "batch") return new Set(document.frames.map((frame) => frame.source.id));
  return new Set(document.source ? [document.source.id] : []);
}

/** The position in a batch, if it changes the result. */
function noiseOf({ method }: Recipe, index: number): number {
  return method.kind === "random" && method.varyPerFrame ? index : 0;
}

/** Finds the frame to select after a change, given the selected one. */
function nearest(before: readonly Frame[], after: readonly Frame[], id: string | null): string {
  const left = new Set(after.map((frame) => frame.id));
  if (id !== null && left.has(id)) return id;
  const index = before.findIndex((frame) => frame.id === id);
  for (let distance = 1; index >= 0 && distance < before.length; distance++) {
    for (const at of [index + distance, index - distance]) {
      const other = before[at];
      if (other && left.has(other.id)) return other.id;
    }
  }
  return after[0]!.id;
}
