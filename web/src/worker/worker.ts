// SPDX-License-Identifier: GPL-3.0-or-later

import init, {
  AnimationReader,
  AnimationWriter,
  Engine,
  Rendered,
  checkSize,
  crc32,
  defaultRecipe,
  type InitOutput,
} from "../wasm/grainwright_wasm.js";
import type {
  AppError,
  ExportOptions,
  ImageRef,
  Job,
  RGB,
  RampOptions,
  Recipe,
  RenderedFrame,
  Request,
  Response,
  Start,
} from "./protocol";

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
/** The image in `engine`. */
let engineKey = "";
let ready: Promise<InitOutput>;
/** Whether this worker does jobs. */
let pooled = false;

/**
 * GIF frames build on each other, so reading goes on from the last one. There
 * is one position for small previews and one for everything else, because both
 * are needed at the same time.
 */
type Reading = { id: string; next: number; reader: AnimationReader };
const readings: { main: Reading | null; still: Reading | null } = { main: null, still: null };
let animation: AnimationWriter | null = null;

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
  if (data.type === "open" || data.type === "render") {
    tasks = tasks.filter(
      (task) => task.type === "export" || (task.type === "open" && data.type !== "open"),
    );
  }
  tasks.push(data);
  pooled ||= data.type !== "open" && data.type !== "render" && data.type !== "export";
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
    if (pooled) scope.postMessage({ type: "idle", memory: (await ready).memory.buffer.byteLength });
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

function source(recipe: Recipe, from = engine) {
  if (!from) throw new Error("no image is open");
  const pixels = from.resizedSource(JSON.stringify(recipe)) as Uint8Array<ArrayBuffer>;
  const { width, height } = recipe.resize;
  // Only one side may be set, so the width follows from what came back.
  if (width !== null) return { width, pixels };
  if (height !== null) return { width: pixels.length / 4 / height, pixels };
  return { width: from.width, pixels };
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

/** Opens an image, or returns null if the task was cancelled. */
async function open(
  task: Extract<Task, { file: Blob }>,
  use: keyof typeof readings,
): Promise<Engine | null> {
  const { file, image } = task;
  if (image.animationFrame > 0) return openAnimationFrame(task, use);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!tasks.includes(task)) return null;
  try {
    return Engine.open(bytes, image.applyExif);
  } catch (error) {
    if (!isAppError(error) || error.code !== "unsupported_format") throw error;
    const opened = await openWithBrowser(file, image.applyExif, error);
    if (tasks.includes(task)) return opened;
    opened.free();
    return null;
  }
}

async function openAnimationFrame(
  task: Extract<Task, { file: Blob }>,
  use: keyof typeof readings,
): Promise<Engine | null> {
  const { id, animationFrame } = task.image;
  let reading = readings[use];
  if (reading?.id !== id || reading.next > animationFrame) {
    const bytes = new Uint8Array(await task.file.arrayBuffer());
    if (!tasks.includes(task)) return null;
    readings[use]?.reader.free();
    readings[use] = null;
    reading = readings[use] = { id, next: 0, reader: new AnimationReader(bytes) };
  }
  try {
    for (let pause = performance.now() + SLICE_MS; reading.next < animationFrame; reading.next++) {
      if (performance.now() >= pause) {
        await newMessages();
        if (!tasks.includes(task)) return null;
        pause = performance.now() + SLICE_MS;
      }
      reading.reader.skip();
    }
    const opened = reading.reader.open();
    reading.next++;
    return opened;
  } catch (error) {
    // Reading cannot go on after a damaged frame.
    readings[use] = null;
    reading.reader.free();
    throw error;
  }
}

/** Puts an image into `engine`. Returns false if the task was cancelled. */
async function load(task: Extract<Task, { file: Blob }>): Promise<boolean> {
  const opened = await open(task, "main");
  if (!opened) return false;
  engine?.free();
  engine = opened;
  engineKey = keyOf(task.image);
  return true;
}

function keyOf({ id, animationFrame, applyExif }: ImageRef) {
  return `${id} ${animationFrame} ${applyExif}`;
}

/** Finishes a recipe in `engine`. Returns false if the task was cancelled. */
async function render(task: Task, onSlice: (engine: Engine) => void): Promise<boolean> {
  const current = engine!;
  for (let finished = false; !finished; ) {
    const pause = performance.now() + SLICE_MS;
    do {
      finished = current.step(STEP_PIXELS);
    } while (!finished && performance.now() < pause);
    onSlice(current);
    if (!finished) {
      await newMessages();
      if (!tasks.includes(task)) return false;
    }
  }
  return true;
}

async function perform(task: Task) {
  const { id } = task;
  if (task.type === "open") {
    if (!(await load(task))) return;
    const { width, height } = engine!;
    scope.postMessage({ type: "opened", id, width, height, delays: [...engine!.delaysCs()] });
    return;
  }
  if (task.type !== "render" && task.type !== "export") {
    await performJob(task);
    return;
  }

  if (!engine) return;
  const start = performance.now();
  const grayscale = engine.begin(JSON.stringify(task.recipe), task.frame);
  const { outputWidth: width, outputHeight: height } = engine;
  if (task.type === "export") {
    if (!(await render(task, (current) => current.dropRows()))) return;
    sendFile(id, engine, task.recipe.upscale, task.options);
    return;
  }

  let y = 0;
  const finished = await render(task, (current) => {
    const pixels = current.takeRows() as Uint8Array<ArrayBuffer>;
    if (pixels.length === 0) return;
    // Read before sending, which empties `pixels`.
    const rows = pixels.length / (width * 4);
    scope.postMessage({ type: "rows", id, width, height, y, pixels }, [pixels.buffer]);
    y += rows;
  });
  if (!finished) return;
  const bytes = engine.palette();
  const palette = Array.from(
    { length: bytes.length / 3 },
    (_, i) => [...bytes.subarray(i * 3, i * 3 + 3)] as RGB,
  );
  const durationMs = performance.now() - start;
  scope.postMessage({ type: "rendered", id, palette, grayscale, durationMs });
}

async function performJob(job: Job) {
  const { id } = job;
  switch (job.type) {
    case "probe": {
      const opened = await open(job, "main");
      if (!opened) return;
      const { width, height } = opened;
      scope.postMessage({ type: "opened", id, width, height, delays: [...opened.delaysCs()] });
      opened.free();
      return;
    }
    case "frame": {
      if (engineKey !== keyOf(job.image) && !(await load(job))) return;
      engine!.begin(JSON.stringify(job.recipe), job.frame);
      if (!(await render(job, (current) => current.dropRows()))) return;
      const image = engine!.rendered();
      const rendered = {
        width: image.width,
        indices: image.indices(),
        alpha: image.alpha(),
        colors: image.colors(),
      } as RenderedFrame;
      image.free();
      const { indices, alpha, colors } = rendered;
      scope.postMessage({ type: "frame", id, rendered }, [
        indices.buffer,
        alpha.buffer,
        colors.buffer,
      ]);
      return;
    }
    case "still": {
      const opened = await open(job, "still");
      if (!opened) return;
      try {
        const recipe = "recipe" in job.size ? job.size.recipe : fitting(opened, job.size.max);
        const { width, pixels } = source(recipe, opened);
        scope.postMessage({ type: "pixels", id, width, pixels }, [pixels.buffer]);
      } finally {
        opened.free();
      }
      return;
    }
    case "compose":
      using(job.rendered, (image) => {
        const pixels = image.rgba() as Uint8Array<ArrayBuffer>;
        scope.postMessage({ type: "pixels", id, width: image.width, pixels }, [pixels.buffer]);
      });
      return;
    case "encode":
      using(job.rendered, (image) => sendFile(id, image, job.upscale, job.options));
      return;
    case "animate":
      using(job.rendered, (image) => {
        const { start, delayCs } = job;
        if (start) {
          animation?.free();
          animation = null;
          animation = new AnimationWriter(image, delayCs, start.plays, start.upscale);
        } else animation!.push(image, delayCs);
      });
      scope.postMessage({ type: "added", id });
      return;
    case "finish": {
      const bytes = animation!.finish() as Uint8Array<ArrayBuffer>;
      animation = null;
      const file = new Blob([bytes], { type: "image/gif" });
      scope.postMessage({ type: "exported", id, file, crc: 0 });
    }
  }
}

function using({ width, indices, alpha, colors }: RenderedFrame, use: (image: Rendered) => void) {
  const image = new Rendered(width, indices, alpha, colors);
  try {
    use(image);
  } finally {
    image.free();
  }
}

/** A recipe that only shrinks the image to fit into a square. */
function fitting({ width, height }: Engine, max: number): Recipe {
  const scale = Math.min(1, max / Math.max(width, height));
  const side = (length: number) => Math.max(1, Math.round(length * scale));
  const resize = { width: side(width), height: side(height) };
  return { ...JSON.parse(defaultRecipe()), resize };
}

function sendFile(id: number, image: Engine | Rendered, upscale: number, options: ExportOptions) {
  const bytes = (
    options.format === "png" ? image.png(upscale, options.compression) : image.gif(upscale)
  ) as Uint8Array<ArrayBuffer>;
  const file = new Blob([bytes], { type: `image/${options.format}` });
  scope.postMessage({ type: "exported", id, file, crc: crc32(bytes) });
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
