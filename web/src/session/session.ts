// SPDX-License-Identifier: GPL-3.0-or-later

import { type Core, isAppError, loadCore } from "./core";
import { cancelled, createWorker, EngineClient, type Opened } from "./engine-client";
import { deepFreeze, equal, History, patched } from "./history";
import { type Candidate, fromFile, fromPaste, fromUrl } from "./import";
import { Sources } from "./sources";
import type {
  AppError,
  Document,
  ExportOptions,
  OpenResult,
  RampOptions,
  Recipe,
  RGB,
  SessionEvent,
  SessionState,
  SourceRef,
} from "./types";

/**
 * How long a render may run during a drag before a newer one replaces it. Long
 * enough to finish most photos, so that the whole image follows the drag.
 */
const DRAG_RENDER_MS = 400;

type Single = Extract<Document, { mode: "single" }>;
type Options = { createWorker?: () => Worker };

export async function createSession(options: Options = {}): Promise<Session> {
  return new Session(await loadCore(), options);
}

/** Everything about the open image: settings, history, rendering, and files. */
export class Session {
  readonly core: Core;
  #createWorker: () => Worker;
  #listeners = new Set<(event: SessionEvent) => void>();
  #state: SessionState;

  #history: History<Single>;
  #sources = new Sources();
  /** Changes that are shown but not recorded. */
  #preview: Single | null = null;

  /** Null after the engine crashed twice on the same document. */
  #client: EngineClient | null;
  #crashedOn: Single | null = null;
  /** The image in the worker. */
  #image: { key: string } | null = null;
  /** The image that the worker is opening for the current document. */
  #opening: string | null = null;
  /** What was last rendered, or is being rendered. */
  #shown: { key: string; recipe: Recipe } | null = null;
  #rendering = false;
  #renderStarted = 0;
  /** Set while a drag waits for the current render. */
  #postponed: ReturnType<typeof setTimeout> | undefined;
  #error: AppError | null = null;
  #palette: RGB[] | null = null;
  /** Images opened before, by key. */
  #opened = new Map<string, Opened>();

  #importing: AbortController | null = null;
  /** The import that is using the worker, which then has no image to render. */
  #importOpening: AbortController | null = null;
  #pasted = 0;
  #exports = new AbortController();
  #waiting: (() => void)[] = [];

  constructor(core: Core, options: Options = {}) {
    this.core = core;
    this.#createWorker = options.createWorker ?? createWorker;
    this.#history = new History<Single>(
      deepFreeze({ mode: "single", source: null, recipe: core.defaultRecipe }),
    );
    this.#client = this.#newClient();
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
    this.#importing?.abort();
    this.cancelExport();
    this.#client?.dispose();
  }

  // Import. Starting another import rejects an unfinished one as `cancelled`.

  /** Opens the first file that can be read. */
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

  setApplyExif(on: boolean) {
    const document = this.#document;
    if (!document.source) return;
    this.#preview = deepFreeze({ ...document, source: { ...document.source, applyExif: on } });
    this.commit();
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

  /** Writes the image with its recorded settings, without any preview. */
  async export(options: ExportOptions): Promise<Blob> {
    const { signal } = this.#exports;
    const { source, recipe } = this.#history.current;
    const client = await this.#clientWith(source, signal);
    return client.export(recipe, options, { signal });
  }

  cancelExport() {
    this.#exports.abort();
    this.#exports = new AbortController();
    this.#wake();
  }

  /** The image after resizing and before any other change. */
  async renderSource(): Promise<ImageData> {
    const { source, recipe } = this.#document;
    return (await this.#clientWith(source)).source(recipe);
  }

  /** A dithered black-to-white ramp. */
  async renderRamp(options: RampOptions): Promise<ImageData> {
    if (!this.#client) throw this.#error;
    return this.#client.ramp(options);
  }

  // Internal

  get #document(): Single {
    return this.#preview ?? this.#history.current;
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

  #record(document: Single, blob?: Blob) {
    if (equal(document, this.#history.current)) return;
    const { source } = document;
    // Before releasing any, so that a file in use is never dropped.
    if (source) this.#sources.retain(source.id, blob ?? this.#sources.get(source.id));
    for (const dropped of this.#history.record(document)) {
      if (dropped.source) this.#sources.release(dropped.source.id);
    }
  }

  async #import(candidates: Candidate[], files: File[] = []): Promise<OpenResult> {
    this.#importing?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    this.#importing = controller;
    this.#update();

    const failed: OpenResult["failed"] = [];
    try {
      for (const [i, { name, load }] of candidates.entries()) {
        try {
          const { id, blob } = await Sources.read(await load(signal));
          signal.throwIfAborted();
          const source = { id, name, animationFrame: 0, delayCs: null, applyExif: true };
          const { animationFrames } = await this.#openImport(source, blob, controller);
          signal.throwIfAborted();
          const resize = { width: null, height: null };
          const recipe = patched(this.#document.recipe, { resize });
          this.#preview = null;
          this.#record(deepFreeze({ mode: "single", source, recipe }), blob);
          return { opened: 1, notOpened: files.slice(i + 1), animationFrames, failed };
        } catch (error) {
          if (signal.aborted) throw cancelled;
          failed.push({ name, error: isAppError(error) ? error : unreadable });
        }
      }
      return { opened: 0, notOpened: [], animationFrames: 1, failed };
    } finally {
      if (this.#importing === controller) this.#importing = null;
      this.#update();
    }
  }

  async #openImport(source: SourceRef, blob: Blob, controller: AbortController): Promise<Opened> {
    this.#importOpening = controller;
    this.#opening = null;
    this.#shown = null;
    this.#client ??= this.#newClient();
    try {
      const opened = await this.#client.open(blob, source.applyExif);
      this.#hasOpened(imageKey(source), opened);
      return opened;
    } finally {
      if (this.#importOpening === controller) this.#importOpening = null;
    }
  }

  #hasOpened(key: string, opened: Opened) {
    this.#image = { key };
    this.#opened.set(key, opened);
  }

  /** Makes the worker show the current document, then reports the new state. */
  #update() {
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
    const { source, recipe } = document;
    if (!source) {
      this.#client?.stop();
      this.#shown = null;
      this.#opening = null;
      this.#rendering = false;
      this.#error = null;
      this.#palette = null;
      return;
    }
    if (!this.#client) {
      if (document === this.#crashedOn) return;
      this.#client = this.#newClient();
    }

    const key = imageKey(source);
    if (this.#opening !== null || this.#image?.key !== key) {
      if (this.#opening !== key) void this.#open(source, key);
      return;
    }
    // Upscaling only affects exports.
    const shown = { key, recipe: patched(recipe, { upscale: 1 }) };
    if (equal(shown, this.#shown)) return;
    if (this.#postpone(shown)) return;
    this.#renderStarted = performance.now();
    this.#shown = shown;
    this.#rendering = true;
    this.#error = null;
    this.#client.render(recipe);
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
      const opened = await client.open(this.#sources.get(source.id), source.applyExif);
      if (client !== this.#client) return;
      this.#hasOpened(key, opened);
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
      if (this.#crashedOn === document) {
        this.#fail(error);
        return;
      }
      this.#crashedOn = document;
    }
    this.#client = this.#newClient();
    this.#update();
  }

  /** Waits until the worker has this image. */
  async #clientWith(source: SourceRef | null, signal?: AbortSignal): Promise<EngineClient> {
    if (!source) throw new Error("no image is open");
    const key = imageKey(source);
    for (;;) {
      const current = this.#document.source;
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
    const { source } = this.#document;
    const opened = source && this.#opened.get(imageKey(source));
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
      selectedFrameId: null,
      needsApply: false,
      frameStatus: {},
      sourceSize,
      outputSize: sourceSize && checked && { width: checked.width, height: checked.height },
      resolvedPalette: this.#palette,
      grayscaleActive: checked?.grayscale ?? false,
      status: this.#status(document),
      error: this.#error,
    };
  }

  #status(document: Single): SessionState["status"] {
    if (this.#importing || this.#importOpening || this.#opening !== null) return "loading";
    if (this.#error) return "error";
    if (!document.source) return "empty";
    return this.#rendering ? "rendering" : "ready";
  }

  #emit(event: SessionEvent) {
    for (const listener of [...this.#listeners]) listener(event);
  }
}

const unreadable: AppError = { code: "decode_failed", message: "This file could not be read." };

/** Images that look the same in the worker have the same key. */
function imageKey({ id, animationFrame, applyExif }: SourceRef): string {
  return `${id} ${animationFrame} ${applyExif}`;
}
