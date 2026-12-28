// SPDX-License-Identifier: GPL-3.0-or-later

import type { AppError, Job, RenderedFrame, Response, Start } from "../worker/protocol";
import { cancelled, crashed, imageData, type Opened } from "./engine-client";

type Results = {
  probe: Opened;
  frame: RenderedFrame;
  still: ImageData;
  compose: ImageData;
  encode: { file: Blob; crc: number };
  animate: void;
  finish: { file: Blob; crc: number };
};

type JobType = keyof Results;
/** A job without its id. */
type Work<T extends JobType> = Omit<Extract<Job, { type: T }>, "id">;

type Options = {
  /** About how much memory it needs, in bytes. */
  cost?: number;
  /** Runs before everything that is not. */
  urgent?: boolean;
  signal?: AbortSignal;
};

type Entry = {
  work: Work<JobType>;
  cost: number;
  urgent: boolean;
  resolve(value: never): void;
  reject(error: AppError): void;
  settled: boolean;
  crashes: number;
};

type Slot = { worker: Worker; id: number; entry: Entry | null };

/** Large images run one after the other instead of filling the memory. */
const MAX_COST = 1 << 30;
/** Engine memory never shrinks, so a worker above this is replaced. */
const MAX_WORKER_MEMORY = 256 << 20;

/** Runs jobs on several workers, which are started when they are needed. */
export class WorkerPool {
  readonly size: number;
  #module: WebAssembly.Module;
  #createWorker: () => Worker;
  #retries: number;
  #slots: Slot[] = [];
  #queue: Entry[] = [];
  #keep = true;
  #disposed = false;

  constructor(
    module: WebAssembly.Module,
    createWorker: () => Worker,
    { size, retries = 1 }: { size: number; retries?: number },
  ) {
    this.#module = module;
    this.#createWorker = createWorker;
    this.size = size;
    this.#retries = retries;
  }

  /** Whether to keep workers that have nothing to do. */
  set keep(keep: boolean) {
    this.#keep = keep;
    if (!keep) for (const slot of this.#slots.filter((s) => !s.entry)) this.#remove(slot);
  }

  run<T extends JobType>(work: Work<T>, options: Options = {}): Promise<Results[T]> {
    const { cost = 0, urgent = false, signal } = options;
    if (this.#disposed || signal?.aborted) return Promise.reject(cancelled);
    return new Promise<Results[T]>((resolve, reject) => {
      const cancel = () => this.#cancel(entry);
      const settle = () => {
        entry.settled = true;
        signal?.removeEventListener("abort", cancel);
      };
      const entry: Entry = {
        work: work as Work<JobType>,
        cost,
        urgent,
        settled: false,
        crashes: 0,
        resolve(value) {
          settle();
          resolve(value);
        },
        reject(error) {
          settle();
          reject(error);
        },
      };
      signal?.addEventListener("abort", cancel, { once: true });
      this.#queue.push(entry);
      this.#next();
    });
  }

  /** Stops the workers and cancels everything. */
  dispose() {
    this.#disposed = true;
    const entries = [...this.#queue, ...this.#slots.flatMap((slot) => slot.entry ?? [])];
    this.#queue = [];
    for (const slot of [...this.#slots]) this.#remove(slot);
    for (const entry of entries) if (!entry.settled) entry.reject(cancelled);
  }

  #cancel(entry: Entry) {
    if (entry.settled) return;
    entry.reject(cancelled);
    this.#queue = this.#queue.filter((other) => other !== entry);
    const slot = this.#slots.find((other) => other.entry === entry);
    // The worker can be used again once it answers with `idle`.
    slot?.worker.postMessage({ type: "cancel", id: slot.id });
    this.#next();
  }

  /** Starts as many jobs as possible. */
  #next() {
    for (;;) {
      const entry = this.#queue.find((e) => e.urgent) ?? this.#queue[0];
      if (!entry) return;
      const busy = this.#slots.filter((slot) => slot.entry);
      const cost = busy.reduce((sum, slot) => sum + slot.entry!.cost, entry.cost);
      if (busy.length === this.size || (busy.length > 0 && cost > MAX_COST)) return;
      this.#queue.splice(this.#queue.indexOf(entry), 1);
      const slot = this.#slots.find((other) => !other.entry) ?? this.#add();
      slot.entry = entry;
      slot.id++;
      slot.worker.postMessage({ ...entry.work, id: slot.id });
    }
  }

  #add(): Slot {
    const slot: Slot = { worker: this.#createWorker(), id: 0, entry: null };
    slot.worker.onmessage = ({ data }: MessageEvent<Response>) => this.#receive(slot, data);
    slot.worker.onerror = (event) => this.#crashed(slot, event.message);
    slot.worker.postMessage({ type: "start", module: this.#module } satisfies Start);
    this.#slots.push(slot);
    return slot;
  }

  #remove(slot: Slot) {
    slot.worker.terminate();
    slot.worker.onmessage = null;
    slot.worker.onerror = null;
    slot.entry = null;
    this.#slots = this.#slots.filter((other) => other !== slot);
  }

  #receive(slot: Slot, message: Response) {
    if (message.type === "crashed") {
      this.#crashed(slot, message.message);
      return;
    }
    if (message.type === "idle") {
      slot.entry = null;
      const waiting = this.#queue.length > 0;
      if (message.memory > MAX_WORKER_MEMORY || !(waiting || this.#keep)) this.#remove(slot);
      this.#next();
      return;
    }
    const { entry } = slot;
    if (!entry || entry.settled) return;
    if (message.type === "error") entry.reject(message.error);
    else entry.resolve(result(message) as never);
  }

  #crashed(slot: Slot, reason: string) {
    if (!this.#slots.includes(slot)) return;
    console.error("A batch worker stopped:", reason);
    const { entry } = slot;
    this.#remove(slot);
    if (entry && !entry.settled) {
      if (entry.crashes++ < this.#retries) this.#queue.unshift(entry);
      else entry.reject(crashed);
    }
    this.#next();
  }
}

function result(message: Response): Results[JobType] {
  switch (message.type) {
    case "opened": {
      const { width, height, delays } = message;
      return { width, height, delays };
    }
    case "frame":
      return message.rendered;
    case "pixels":
      return imageData(message.pixels, message.width);
    case "exported":
      return { file: message.file, crc: message.crc };
    default:
      return undefined;
  }
}

/** Like `Promise.all`, but runs only a few at a time and stops at an error. */
export async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  let failed = false;
  const lane = async () => {
    while (next < items.length && !failed) {
      const index = next++;
      try {
        results[index] = await run(items[index]!, index);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}
