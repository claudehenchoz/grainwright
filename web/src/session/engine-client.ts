// SPDX-License-Identifier: GPL-3.0-or-later

import type {
  AppError,
  ExportOptions,
  ImageRef,
  RGB,
  RampOptions,
  Recipe,
  Request,
  Response,
  Start,
} from "../worker/protocol";

export type Opened = {
  width: number;
  height: number;
  /** One entry for each frame of a GIF, in hundredths of a second. */
  delays: number[];
};

export type RenderEvents = {
  /** Finished rows, starting at `y`. `width` and `height` are the full size. */
  rows(id: number, y: number, rows: ImageData, width: number, height: number): void;
  rendered(id: number, result: { palette: RGB[]; grayscale: boolean; durationMs: number }): void;
  /** `id` is null if the engine crashed. The client can then not be used again. */
  error(id: number | null, error: AppError): void;
};

type Pending = { resolve(value: never): void; reject(error: AppError): void };

export const cancelled: AppError = { code: "cancelled", message: "This was cancelled." };

export const crashed: AppError = {
  code: "engine_crashed",
  message: "The image engine stopped unexpectedly. The image may need too much memory.",
};

/**
 * Talks to one engine worker.
 *
 * Events only ever belong to the latest render. Messages about older ones can
 * still be on their way when a new render starts, and are dropped here.
 */
export class EngineClient {
  #worker: Worker;
  #events: RenderEvents;
  #lastId = 0;
  #render: number | null = null;
  #open: number | null = null;
  #opening: { file: Blob; image: ImageRef } | null = null;
  /** The image that callers believe is open. */
  #image: { file: Blob; image: ImageRef } | null = null;
  /** Whether the worker has opened another image, whose request was replaced. */
  #wrongImage = false;
  #restore: number | null = null;
  #pending = new Map<number, Pending>();
  #crash: AppError | null = null;

  constructor(events: RenderEvents, module: WebAssembly.Module, worker = createWorker()) {
    this.#events = events;
    this.#worker = worker;
    worker.onmessage = ({ data }: MessageEvent<Response>) => this.#receive(data);
    // Such as when the worker's script cannot be loaded.
    worker.onerror = (event) => this.#crashed(event.message);
    worker.postMessage({ type: "start", module } satisfies Start);
  }

  /**
   * Opens an image and stops the current render. Opening another image first
   * cancels this one. If the file cannot be read, the old image stays open.
   */
  open(file: Blob, image: ImageRef): Promise<Opened> {
    this.#render = null;
    if (this.#open !== null) this.#settle(this.#open)?.reject(cancelled);
    const id = this.#nextId();
    this.#open = id;
    this.#opening = { file, image };
    return this.#request({ type: "open", id, file, image });
  }

  /** Starts a render, replacing any that is not finished. Returns its id. */
  render(recipe: Recipe, frame = 0): number {
    const id = this.#nextId();
    this.#render = id;
    this.#send({ type: "render", id, recipe, frame });
    return id;
  }

  /** Stops the current render. */
  stop() {
    if (this.#render !== null) this.#send({ type: "cancel", id: this.#render });
    this.#render = null;
  }

  /** Renders and writes a file. An unfinished render continues afterwards. */
  export(
    recipe: Recipe,
    options: ExportOptions,
    { frame = 0, signal }: { frame?: number; signal?: AbortSignal } = {},
  ): Promise<Blob> {
    if (signal?.aborted) return Promise.reject(cancelled);
    const id = this.#nextId();
    const cancel = () => {
      this.#send({ type: "cancel", id });
      this.#settle(id)?.reject(cancelled);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    return this.#request<Blob>({ type: "export", id, recipe, frame, options }).finally(() =>
      signal?.removeEventListener("abort", cancel),
    );
  }

  /** The open image after resizing and before any other change. */
  source(recipe: Recipe): Promise<ImageData> {
    return this.#request({ type: "source", id: this.#nextId(), recipe });
  }

  /** A dithered black-to-white ramp. */
  ramp(options: RampOptions): Promise<ImageData> {
    return this.#request({ type: "ramp", id: this.#nextId(), options });
  }

  /** Stops the worker and cancels everything. */
  dispose() {
    this.#stop(cancelled);
  }

  #nextId() {
    return ++this.#lastId;
  }

  #send(request: Request) {
    if (!this.#crash) this.#worker.postMessage(request);
  }

  #request<T>(request: Request): Promise<T> {
    if (this.#crash) return Promise.reject(this.#crash);
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(request.id, { resolve, reject });
      this.#send(request);
    });
  }

  #settle(id: number): Pending | undefined {
    const pending = this.#pending.get(id);
    this.#pending.delete(id);
    if (id === this.#open) this.#open = null;
    return pending;
  }

  #receive(message: Response) {
    switch (message.type) {
      case "opened": {
        const { width, height, delays } = message;
        const expected = message.id === this.#open;
        this.#wrongImage = !expected && message.id !== this.#restore;
        if (expected) this.#image = this.#opening;
        this.#settle(message.id)?.resolve({ width, height, delays } as never);
        break;
      }
      case "exported":
        this.#settle(message.id)?.resolve(message.file as never);
        break;
      case "pixels":
        this.#settle(message.id)?.resolve(imageData(message.pixels, message.width) as never);
        break;
      case "rows": {
        if (message.id !== this.#render) break;
        const { id, width, height, y, pixels } = message;
        this.#events.rows(id, y, imageData(pixels, width), width, height);
        break;
      }
      case "rendered": {
        if (message.id !== this.#render) break;
        const { id, palette, grayscale, durationMs } = message;
        this.#events.rendered(id, { palette, grayscale, durationMs });
        break;
      }
      case "error":
        if (message.id === this.#render) this.#events.error(message.id, message.error);
        else {
          if (message.id === this.#open) this.#restoreImage();
          this.#settle(message.id)?.reject(message.error);
        }
        break;
      case "crashed":
        this.#crashed(message.message);
        break;
    }
  }

  /** Makes the worker go back to the image that callers believe is open. */
  #restoreImage() {
    if (!this.#wrongImage || !this.#image) return;
    this.#restore = this.#nextId();
    this.#send({ type: "open", id: this.#restore, ...this.#image });
  }

  #crashed(reason: string) {
    if (this.#crash) return;
    console.error("The engine stopped:", reason);
    this.#stop(crashed);
    this.#events.error(null, crashed);
  }

  #stop(error: AppError) {
    this.#crash = error;
    this.#render = null;
    this.#open = null;
    this.#worker.terminate();
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
  }
}

export function imageData(pixels: Uint8Array<ArrayBuffer>, width: number) {
  const data = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.length);
  return new ImageData(data, width);
}

export function createWorker() {
  return new Worker(new URL("../worker/worker.ts", import.meta.url), { type: "module" });
}
