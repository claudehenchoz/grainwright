// SPDX-License-Identifier: GPL-3.0-or-later

import init, { Engine } from "../wasm/grainwright_wasm.js";
import type { AppError, RGB, Request, Response } from "./protocol";

/** How long to work before checking for new messages. */
const SLICE_MS = 8;
/** About 1 ms of work in the slowest common case. */
const STEP_PIXELS = 8192;

type Task = Exclude<Request, { type: "cancel" }>;

/** Tasks in the order they run. The first one may be in progress. */
let tasks: Task[] = [];
let running = false;
let engine: Engine | null = null;

const scope = self as unknown as {
  postMessage(message: Response, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<Request>) => void) | null;
};

scope.onmessage = ({ data }) => {
  if (data.type === "cancel") {
    tasks = tasks.filter((task) => task.id !== data.id);
    return;
  }
  // A new image or recipe makes earlier renders pointless, and a new image also
  // replaces earlier ones. Exports are never dropped.
  if (data.type !== "export") {
    tasks = tasks.filter(
      (task) => task.type === "export" || (task.type === "open" && data.type !== "open"),
    );
  }
  tasks.push(data);
  if (!running) void run();
};

async function run() {
  running = true;
  try {
    await init();
    for (let task = tasks[0]; task; task = tasks[0]) {
      try {
        await perform(task);
      } catch (error) {
        if (!isAppError(error)) throw error;
        scope.postMessage({ type: "error", id: task.id, error });
      }
      tasks = tasks.filter((other) => other !== task);
    }
    running = false;
  } catch (error) {
    // The engine's memory may be damaged, so `running` stays set and nothing
    // else is started.
    scope.postMessage({ type: "crashed", message: String(error) });
  }
}

async function perform(task: Task) {
  if (task.type === "open") {
    const file = new Uint8Array(await task.file.arrayBuffer());
    if (!tasks.includes(task)) return;
    const opened = Engine.open(file, task.applyExif);
    engine?.free();
    engine = opened;
    const { width, height, animationFrames } = opened;
    scope.postMessage({ type: "opened", id: task.id, width, height, animationFrames });
    return;
  }

  if (!engine) return;
  const start = performance.now();
  const grayscale = engine.begin(JSON.stringify(task.recipe), task.frame);
  const { outputWidth: width, outputHeight: height } = engine;
  let y = 0;
  for (let finished = false; !finished; ) {
    const pause = performance.now() + SLICE_MS;
    do {
      finished = engine.step(STEP_PIXELS);
    } while (!finished && performance.now() < pause);

    const pixels = engine.takeRows() as Uint8Array<ArrayBuffer>;
    if (task.type === "render" && pixels.length > 0) {
      // Read before sending, which empties `pixels`.
      const rows = pixels.length / (width * 4);
      scope.postMessage({ type: "rows", id: task.id, width, height, y, pixels }, [pixels.buffer]);
      y += rows;
    }
    if (!finished) {
      await newMessages();
      if (!tasks.includes(task)) return;
    }
  }

  if (task.type === "render") {
    const bytes = engine.palette();
    const palette = Array.from(
      { length: bytes.length / 3 },
      (_, i) => [...bytes.subarray(i * 3, i * 3 + 3)] as RGB,
    );
    const durationMs = performance.now() - start;
    scope.postMessage({ type: "rendered", id: task.id, palette, grayscale, durationMs });
  } else {
    const { options, recipe } = task;
    const bytes =
      options.format === "png"
        ? engine.png(recipe.upscale, options.compression)
        : engine.gif(recipe.upscale);
    const file = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: `image/${options.format}` });
    scope.postMessage({ type: "exported", id: task.id, file });
  }
}

const channel = new MessageChannel();

/** Lets waiting messages arrive. Unlike a timer, this has no minimum delay. */
function newMessages(): Promise<void> {
  return new Promise((resolve) => {
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });
}

function isAppError(error: unknown): error is AppError {
  return typeof error === "object" && error !== null && !(error instanceof Error) && "code" in error;
}
