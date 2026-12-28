// SPDX-License-Identifier: GPL-3.0-or-later

import { createContext } from "svelte";
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import type { Session } from "../session/session";
import type {
  AppError,
  BatchExportOptions,
  Frame,
  Method,
  OpenResult,
  Recipe,
  RGBA,
  SessionEvent,
  SessionState,
  SourceRef,
} from "../session/types";
import { count } from "./names";
import { Picture } from "./picture";

export type Notice = {
  id: number;
  kind: "info" | "error";
  text: string;
  details?: string[];
  action?: { label: string; run(): void };
};

export type DialogName = "open" | "export" | "leave" | "apply" | "about" | "matrix";

type Fixed = { colors: Extract<Recipe["palette"], { kind: "fixed" }>["colors"]; recolor: RGBA[] | null };

/** Export choices, which stay until the page closes. */
type ExportChoices = {
  format: "png" | "gif";
  compression: "default" | "none" | "fast" | "best";
  output: BatchExportOptions["output"];
  timing: "fps" | "source";
  fps: number;
  repeat: "forever" | "once" | "times";
  times: number;
};

export const [getApp, setApp] = createContext<App>();

/** What the interface shows, apart from what the session knows. */
export class App {
  readonly session: Session;
  state = $state.raw() as SessionState;

  notices = $state.raw<Notice[]>([]);
  /** Read aloud by screen readers. */
  announcement = $state("");
  dialog = $state<DialogName | null>(null);
  /** What is being opened, once that takes a noticeable time. */
  opening = $state<string | null>(null);
  slow = $state(false);

  /** Changes whenever there is something new to draw. */
  drawing = $state(0);
  picture: Picture | null = null;
  original = $state.raw<Picture | null>(null);
  #pictureKey = "";

  marked = new SvelteSet<string>();
  thumbnails = new SvelteMap<string, ImageData>();
  exporting = $state<{ done: number; total: number } | null>(null);
  choices = $state<ExportChoices>({
    format: "png",
    compression: "default",
    output: "files",
    timing: "fps",
    fps: 10,
    repeat: "forever",
    times: 2,
  });

  /** What was last used, for when the user switches back. */
  methods: { [K in Method["kind"]]?: { method: Method; strength: number } } = {};
  fixed: Fixed | null = null;

  #lastNotice = 0;
  #slowTimer: ReturnType<typeof setTimeout> | undefined;
  #openings = 0;
  #unsubscribe: () => void;

  constructor(session: Session) {
    this.session = session;
    this.state = session.state;
    this.#remember(session.state.document.recipe);
    this.#unsubscribe = session.subscribe((event) => this.#receive(event));
  }

  dispose() {
    this.#unsubscribe();
    this.session.dispose();
  }

  recipe = $derived(this.state.document.recipe);
  frames = $derived(this.state.document.mode === "batch" ? this.state.document.frames : null);
  frameIndex = $derived(
    this.frames?.findIndex((frame) => frame.id === this.state.selectedFrameId) ?? 0,
  );
  source: SourceRef | null = $derived(
    this.state.document.mode === "batch"
      ? (this.frames![this.frameIndex]?.source ?? null)
      : this.state.document.source,
  );

  /** The size of the exported file. */
  exportSize = $derived.by(() => {
    const { outputSize } = this.state;
    const { upscale } = this.recipe;
    return outputSize && { width: outputSize.width * upscale, height: outputSize.height * upscale };
  });
  /** Matches the limit in the engine, which checks it again on export. */
  exportTooLarge = $derived.by(() => {
    const size = this.exportSize;
    return !!size && (Math.max(size.width, size.height) > 32_767 || size.width * size.height > 64e6);
  });

  /** Settings that are used at once. Shows the reason if they are not valid. */
  apply(patch: Partial<Recipe>): AppError | null {
    const error = this.session.apply(patch);
    if (error) this.fail(error);
    return error;
  }

  undo() {
    this.session.undo();
    this.announce("Undone");
  }

  redo() {
    this.session.redo();
    this.announce("Redone");
  }

  announce(text: string) {
    // The same text twice is not read again without a change.
    this.announcement = text === this.announcement ? `${text}\u00a0` : text;
  }

  notify(notice: Omit<Notice, "id">) {
    this.notices = [...this.notices, { ...notice, id: ++this.#lastNotice }];
  }

  dismiss(id: number) {
    this.notices = this.notices.filter((notice) => notice.id !== id);
  }

  fail(error: unknown) {
    const { code, message } = asAppError(error);
    if (code !== "cancelled") this.notify({ kind: "error", text: message });
  }

  // Opening

  openFiles(files: File[]) {
    if (files.length === 0) return;
    const name = files.length === 1 ? files[0]!.name : count(files.length, "file");
    return this.#open(name, files.length, () => this.session.openFiles(files));
  }

  openUrl(url: string) {
    return this.#open(url.trim().slice(0, 80), 1, () => this.session.openUrl(url));
  }

  openPaste(data: DataTransfer) {
    return this.#open("the pasted image", 1, () => this.session.openPaste(data));
  }

  startBatch(files: File[] = []) {
    const name = files.length > 0 ? count(files.length, "more file") : "all frames";
    return this.#open(name, files.length, () => this.session.startBatch(files));
  }

  /** Returns whether anything was opened. */
  async #open(name: string, total: number, run: () => Promise<OpenResult>): Promise<boolean> {
    this.#openings++;
    this.opening = name;
    clearTimeout(this.#slowTimer);
    this.#slowTimer = setTimeout(() => (this.slow = true), 300);
    const before = this.state.document.mode;
    try {
      const result = await run();
      if (result.opened > 0) this.notices = [];
      this.#report(result, total, before);
      return result.opened > 0;
    } catch (error) {
      this.fail(error);
      return false;
    } finally {
      if (--this.#openings === 0) {
        clearTimeout(this.#slowTimer);
        this.slow = false;
        this.opening = null;
      }
    }
  }

  #report({ opened, notOpened, animationFrames, failed }: OpenResult, total: number, before: string) {
    if (failed.length === 1 && total <= 1) {
      this.notify({ kind: "error", text: failed[0]!.error.message });
    } else if (failed.length > 0) {
      this.notify({
        kind: "error",
        text: `${failed.length} of ${count(total, "file")} could not be opened.`,
        details: failed.map(({ name, error }) => `${name}: ${error.message}`),
      });
    }
    if (opened === 0) return;

    if (this.frames) {
      const added = before === "batch" ? `${count(opened, "frame")} added` : "Batch started";
      this.announce(`${added}. The batch has ${count(this.frames.length, "frame")}.`);
      return;
    }
    const name = this.source?.name ?? "";
    const { width, height } = this.state.sourceSize ?? { width: 0, height: 0 };
    this.announce(`Opened ${name}, ${width} by ${height} pixels`);
    if (notOpened.length > 0) {
      const others = notOpened.length === 1 ? "1 other file was" : `${notOpened.length} other files were`;
      this.notify({
        kind: "info",
        text: `Opened ${name}. ${others} not opened.`,
        action: {
          label: `Start batch with all ${notOpened.length + 1}`,
          run: () => this.startBatch(notOpened),
        },
      });
    } else if (animationFrames > 1) {
      this.notify({
        kind: "info",
        text: `This GIF has ${animationFrames} frames. Showing the first.`,
        action: { label: "Start batch with all frames", run: () => this.startBatch() },
      });
    }
  }

  // Showing

  async toggleOriginal() {
    if (this.original) {
      this.original = null;
      return;
    }
    const { document, selectedFrameId } = this.state;
    try {
      const pixels = await this.session.renderSource();
      // The settings may have changed in the meantime.
      if (this.state.document !== document || this.state.selectedFrameId !== selectedFrameId) return;
      const original = new Picture(pixels.width, pixels.height);
      original.put(pixels, 0);
      this.original = original;
    } catch (error) {
      this.fail(error);
    }
  }

  /** Dithers a ramp, or returns null while that is not possible. */
  async ramp(options: Parameters<Session["renderRamp"]>[0]): Promise<ImageData | null> {
    return this.session.renderRamp(options).catch(() => null);
  }

  async loadThumbnail(frame: Frame, size: number, signal: AbortSignal) {
    const key = thumbnailKey(frame);
    if (this.thumbnails.has(key)) return;
    try {
      this.thumbnails.set(key, await this.session.renderThumbnail(frame.id, size, signal));
    } catch (error) {
      // A frame that cannot be read is reported when it is applied.
      if (!isAppError(error)) throw error;
    }
  }

  openExport() {
    if (!this.source || this.dialog) return;
    // A value set with the keyboard may still be waiting to be recorded.
    this.session.commit();
    this.dialog = this.frames && this.state.needsApply ? "apply" : "export";
  }

  #receive(event: SessionEvent) {
    switch (event.type) {
      case "state":
        this.#update(event.state);
        break;
      case "rows":
        this.#put(event.rows, event.y);
        break;
      case "progress":
        if (event.task === "export") this.exporting = event;
        if (event.task === "apply") this.#announceProgress(event.done, event.total);
    }
  }

  #update(state: SessionState) {
    const before = this.state;
    this.state = state;
    const { recipe } = state.document;
    if (recipe !== before.document.recipe || state.selectedFrameId !== before.selectedFrameId) {
      this.original = null;
    }
    if (recipe !== before.document.recipe) this.#remember(recipe);
    if (state.status === "empty") {
      this.picture = null;
      this.#pictureKey = "";
      this.drawing++;
    }
    if (state.document !== before.document && this.marked.size > 0) {
      const ids = new Set(this.frames?.map((frame) => frame.id));
      for (const id of this.marked) if (!ids.has(id)) this.marked.delete(id);
    }
  }

  #remember({ method, strength, palette, recolor }: Recipe) {
    this.methods[method.kind] = { method, strength };
    if (palette.kind === "fixed") this.fixed = { colors: palette.colors, recolor };
  }

  #put(rows: ImageData, y: number) {
    const { width, height } = this.state.outputSize!;
    const { id, animationFrame, applyExif } = this.source!;
    const key = `${id} ${animationFrame} ${applyExif}`;
    const old = this.picture;
    if (!old || old.width !== width || old.height !== height || key !== this.#pictureKey) {
      this.picture = new Picture(width, height);
      if (old && key === this.#pictureKey) this.picture.copy(old);
      this.#pictureKey = key;
    }
    this.picture!.put(rows, y);
    this.drawing++;
  }

  #announceProgress(done: number, total: number) {
    const quarter = (n: number) => Math.floor((n * 4) / total);
    if (done === total) this.announce(`Settings applied to ${count(total, "frame")}`);
    else if (quarter(done) > quarter(done - 1)) this.announce(`Applying: ${quarter(done) * 25}%`);
  }
}

export const thumbnailKey = ({ source }: Frame) =>
  `${source.id} ${source.animationFrame} ${source.applyExif}`;

export function isAppError(error: unknown): error is AppError {
  return typeof error === "object" && error !== null && !(error instanceof Error) && "code" in error;
}

export function asAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  console.error(error);
  return { code: "engine_crashed", message: "Something unexpected went wrong. Try that again." };
}
