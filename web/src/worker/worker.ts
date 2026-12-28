// SPDX-License-Identifier: GPL-3.0-or-later

import init, { Engine, checkSize, defaultRecipe } from "../wasm/grainwright_wasm.js";
import type { AppError, RGB, RampOptions, Recipe, Request, Response, Start } from "./protocol";

/** How long to work before checking for new messages. */
const SLICE_MS = 8;
/** About 1 ms of work in the slowest common case. */
const STEP_PIXELS = 8192;

type Quick = Extract<Request, { type: "source" | "ramp" }>;
type Task = Exclude<Request, Quick | { type: "cancel" }>;

/** Tasks in the order they run. The first one may be in progress. */
let tasks: Task[] = [];
let running = false;
let engine: Engine | null = null;
let ready: Promise<unknown>;

const scope = self as unknown as {
  postMessage(message: Response, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<Start | Request>) => void) | null;
};

scope.onmessage = ({ data }) => {
  if (data.type === "start") {
    ready = init({ module_or_path: data.module });
    return;
  }
  if (data.type === "source" || data.type === "ramp") {
    void answer(data);
    return;
  }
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
    await ready;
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
    crash(error);
  }
}

function crash(error: unknown) {
  scope.postMessage({ type: "crashed", message: String(error) });
}

/** Handles short requests, even while a render is paused between slices. */
async function answer(request: Quick) {
  try {
    await ready;
    const { width, pixels } = request.type === "ramp" ? ramp(request.options) : source(request.recipe);
    scope.postMessage({ type: "pixels", id: request.id, width, pixels }, [pixels.buffer]);
  } catch (error) {
    if (isAppError(error)) scope.postMessage({ type: "error", id: request.id, error });
    else crash(error);
  }
}

function source(recipe: Recipe) {
  if (!engine) throw new Error("no image is open");
  const pixels = engine.resizedSource(JSON.stringify(recipe)) as Uint8Array<ArrayBuffer>;
  const { width, height } = recipe.resize;
  // Only one side may be set, so the width follows from what came back.
  if (width !== null) return { width, pixels };
  if (height !== null) return { width: pixels.length / 4 / height, pixels };
  return { width: engine.width, pixels };
}

function ramp({ width, height, palette, recolor, method, strength }: RampOptions) {
  const row = new Uint8Array(width * 4).fill(255);
  for (let x = 0; x < width; x++) {
    row.fill(Math.round((x * 255) / Math.max(width - 1, 1)), x * 4, x * 4 + 3);
  }
  const image = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) image.set(row, y * width * 4);
  const colors = { kind: "fixed", colors: palette };
  const recipe = { ...JSON.parse(defaultRecipe()), palette: colors, recolor, method, strength };
  const own = Engine.fromPixels(image, width, height);
  try {
    own.begin(JSON.stringify(recipe), 0);
    while (!own.step(1 << 20));
    return { width, pixels: own.takeRows() as Uint8Array<ArrayBuffer> };
  } finally {
    own.free();
  }
}

/** Uses the browser's decoder for files that the engine does not support. */
async function openWithBrowser(file: Blob, applyExif: boolean, unsupported: unknown) {
  const start = await file.slice(0, 1024).text();
  // A drawing has no fixed pixels, and may load other files.
  if (file.type === "image/svg+xml" || start.includes("<svg")) throw unsupported;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
      imageOrientation: applyExif ? "from-image" : "none",
    });
  } catch {
    throw unsupported;
  }
  try {
    const { width, height } = bitmap;
    checkSize(width, height);
    const context = new OffscreenCanvas(width, height).getContext("2d", {
      willReadFrequently: true,
    });
    if (!context) throw unsupported;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    return Engine.fromPixels(new Uint8Array(data.buffer), width, height);
  } finally {
    bitmap.close();
  }
}

async function perform(task: Task) {
  if (task.type === "open") {
    const file = new Uint8Array(await task.file.arrayBuffer());
    if (!tasks.includes(task)) return;
    let opened: Engine;
    try {
      opened = Engine.open(file, task.applyExif);
    } catch (error) {
      if (!isAppError(error) || error.code !== "unsupported_format") throw error;
      opened = await openWithBrowser(task.file, task.applyExif, error);
      if (!tasks.includes(task)) {
        opened.free();
        return;
      }
    }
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
