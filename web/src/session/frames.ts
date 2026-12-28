// SPDX-License-Identifier: GPL-3.0-or-later

import type { AppError, Recipe, RenderedFrame } from "../worker/protocol";
import { isAppError } from "./core";
import { cancelled } from "./engine-client";
import type { WorkerPool } from "./pool";
import type { SourceRef } from "./types";

/** Everything that decides how a finished frame looks. */
export type FrameJob = {
  /** The same for frames that look the same. */
  key: string;
  file: Blob;
  source: SourceRef;
  recipe: Recipe;
  /** The position in the batch, if it matters. */
  noise: number;
  /** About how much memory it needs, in bytes. */
  cost: number;
};

type Running = {
  result: Promise<RenderedFrame>;
  controller: AbortController;
  /** How many callers are waiting, apart from background rendering. */
  users: number;
};

const CACHE_BYTES = 512 << 20;

/** Renders batch frames in the background, and keeps the finished ones. */
export class FrameRenderer {
  #pool: WorkerPool;
  #finished: (key: string) => void;
  #wanted: FrameJob[] = [];
  #wantedKeys = new Set<string>();
  #running = new Map<string, Running>();
  /** The least recently used first. */
  #cache = new Map<string, RenderedFrame>();
  #cacheBytes = 0;
  /** Finished before, even if no longer in the cache. */
  #done = new Set<string>();
  #errors = new Map<string, AppError>();

  /** `finished` is called for every frame that is done or has failed. */
  constructor(pool: WorkerPool, finished: (key: string) => void) {
    this.#pool = pool;
    this.#finished = finished;
  }

  /** Renders these in the background, in this order, and stops others. */
  want(jobs: FrameJob[]) {
    if (jobs === this.#wanted) return;
    this.#wanted = jobs;
    this.#wantedKeys = new Set(jobs.map((job) => job.key));
    for (const [key, running] of this.#running) this.#stopUnused(key, running);
    this.#next();
  }

  status(key: string): "queued" | "done" | "error" {
    if (this.#errors.has(key)) return "error";
    return this.#done.has(key) ? "done" : "queued";
  }

  error(key: string): AppError | undefined {
    return this.#errors.get(key);
  }

  /** Allows failed frames to be tried again. */
  forgetErrors() {
    this.#errors.clear();
    this.#next();
  }

  dropCache() {
    this.#cache.clear();
    this.#cacheBytes = 0;
  }

  /** Renders a frame before others, unless it is still in the cache. */
  get(job: FrameJob, signal?: AbortSignal): Promise<RenderedFrame> {
    if (signal?.aborted) return Promise.reject(cancelled);
    const cached = this.#cache.get(job.key);
    if (cached) {
      this.#cache.delete(job.key);
      this.#cache.set(job.key, cached);
      return Promise.resolve(cached);
    }
    const known = this.#errors.get(job.key);
    if (known) return Promise.reject(known);
    const running = this.#running.get(job.key) ?? this.#start(job, true);
    running.users++;
    return new Promise<RenderedFrame>((resolve, reject) => {
      const cancel = () => {
        reject(cancelled);
        running.users--;
        this.#stopUnused(job.key, running);
      };
      signal?.addEventListener("abort", cancel, { once: true });
      running.result.then(resolve, reject).finally(() => {
        signal?.removeEventListener("abort", cancel);
      });
    });
  }

  #stopUnused(key: string, running: Running) {
    if (running.users > 0 || this.#wantedKeys.has(key)) return;
    if (this.#running.get(key) === running) this.#running.delete(key);
    running.controller.abort();
  }

  #start(job: FrameJob, urgent: boolean): Running {
    const { key, file, source, recipe, noise, cost } = job;
    const { id, animationFrame, applyExif } = source;
    const controller = new AbortController();
    const image = { id, animationFrame, applyExif };
    const result = this.#pool.run<"frame">(
      { type: "frame", file, image, recipe, frame: noise },
      { cost, urgent, signal: controller.signal },
    );
    const running: Running = { result, controller, users: 0 };
    this.#running.set(key, running);
    result.then(
      (rendered) => {
        this.#keep(key, rendered);
        this.#end(key, running);
      },
      (error: unknown) => {
        if (controller.signal.aborted || !isAppError(error) || error.code === "cancelled") return;
        this.#errors.set(key, error);
        this.#end(key, running);
      },
    );
    return running;
  }

  #end(key: string, running: Running) {
    if (this.#running.get(key) === running) this.#running.delete(key);
    this.#next();
    this.#finished(key);
  }

  /** Keeps every worker busy, but leaves the rest open to changes. */
  #next() {
    for (const job of this.#wanted) {
      if (this.#running.size >= this.#pool.size) return;
      const { key } = job;
      if (this.#done.has(key) || this.#errors.has(key) || this.#running.has(key)) continue;
      this.#start(job, false);
    }
  }

  #keep(key: string, rendered: RenderedFrame) {
    this.#done.add(key);
    this.#cache.set(key, rendered);
    this.#cacheBytes += bytes(rendered);
    for (const [old, frame] of this.#cache) {
      if (this.#cacheBytes <= CACHE_BYTES) break;
      this.#cache.delete(old);
      this.#cacheBytes -= bytes(frame);
    }
  }
}

function bytes({ indices, alpha, colors }: RenderedFrame) {
  return indices.length + alpha.length + colors.length;
}
