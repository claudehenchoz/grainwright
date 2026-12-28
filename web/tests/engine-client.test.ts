// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, expect, test } from "vitest";
import { EngineClient, type RenderEvents } from "../src/session/engine-client";
import type { AppError, Recipe, Request, Response } from "../src/worker/protocol";

const DEFAULT: Recipe = {
  version: 1,
  resize: { width: null, height: null },
  grayscale: false,
  saturation: 0,
  contrast: 0,
  brightness: 0,
  palette: { kind: "fixed", colors: [[0, 0, 0], [200, 30, 40], [90, 220, 120], [255, 255, 255]] },
  recolor: null,
  method: { kind: "diffusion", matrix: "FloydSteinberg", serpentine: true },
  strength: 1,
  upscale: 1,
};

async function photo(width: number, height: number, seed = 1): Promise<Blob> {
  const image = new ImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const x = i % width;
    const y = Math.floor(i / width);
    const wave = 128 + 90 * Math.sin((x * seed) / 47) * Math.cos(y / 31) + ((x * 31 + y * 17) % 23);
    image.data.set([wave, 255 - wave * 0.7, (x / width) * 255, 255], i * 4);
  }
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d")!.putImageData(image, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

/** Draws events the way the interface will, and notes every one. */
class Screen implements RenderEvents {
  canvas = new Uint8ClampedArray();
  /** The latest render that was asked for. */
  wanted: number | null = null;
  outdated = 0;
  gaps = 0;
  finished = 0;
  firstRows = 0;
  #nextRow = 0;
  #id = 0;
  #waiting: { resolve(): void; reject(error: AppError): void }[] = [];

  rows(id: number, y: number, rows: ImageData, width: number, height: number) {
    if (id !== this.wanted) this.outdated++;
    if (id !== this.#id) {
      this.#id = id;
      this.#nextRow = 0;
      this.firstRows = performance.now();
    }
    if (y !== this.#nextRow) this.gaps++;
    this.#nextRow = y + rows.height;
    const size = width * height * 4;
    if (this.canvas.length !== size) this.canvas = new Uint8ClampedArray(size);
    this.canvas.set(rows.data, y * width * 4);
  }

  rendered(id: number) {
    if (id !== this.wanted) this.outdated++;
    this.finished++;
    for (const { resolve } of this.#waiting.splice(0)) resolve();
  }

  error(_id: number | null, error: AppError) {
    for (const { reject } of this.#waiting.splice(0)) reject(error);
  }

  done(): Promise<void> {
    return new Promise((resolve, reject) => this.#waiting.push({ resolve, reject }));
  }
}

const clients: EngineClient[] = [];
afterEach(() => {
  for (const client of clients.splice(0)) client.dispose();
});

function start(worker?: Worker) {
  const screen = new Screen();
  const client = new EngineClient(screen, worker);
  clients.push(client);
  const render = (recipe: Recipe) => {
    screen.wanted = client.render(recipe);
    return screen.done();
  };
  return { client, screen, render };
}

/** The right pixels for a recipe, from an engine that did nothing else. */
async function fresh(file: Blob, recipe: Recipe) {
  const { client, screen, render } = start();
  await client.open(file, true);
  await render(recipe);
  return screen.canvas;
}

const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Variations that restart from different stages. */
function variation(i: number): Recipe {
  const changes: Partial<Recipe>[] = [
    { saturation: (i * 7) % 90 },
    { strength: 0.5 + (i % 50) / 100 },
    { method: { kind: "bayer", x: 8, y: 8 } },
    { recolor: [[i % 256, 0, 0, 255], [0, 90, 0, 255], [0, 0, 120, 255], [250, 250, 250, 128]] },
    { palette: { kind: "auto", count: 16 }, contrast: i % 40 },
    { resize: { width: 300 + (i % 60), height: null } },
    { palette: { kind: "fixed", colors: [[0, 0, 0], [255, 255, 255]] } },
  ];
  return { ...DEFAULT, ...changes[i % changes.length] };
}

test("rapid edits never show an outdated result", { timeout: 60_000 }, async () => {
  const file = await photo(800, 600);
  const { client, screen, render } = start();
  await client.open(file, true);

  for (const wait of [0, 4, 16, 40]) {
    for (let i = 0; i < 40; i++) {
      render(variation(i + wait)).catch(() => {});
      await pause(wait);
    }
    const last = variation(wait * 3 + 5);
    await render(last);
    expect(same(screen.canvas, await fresh(file, last))).toBe(true);
  }
  // Give stray messages time to arrive.
  await pause(100);
  expect(screen.outdated).toBe(0);
  expect(screen.gaps).toBe(0);
});

test("a new edit interrupts a slow render", { timeout: 30_000 }, async ({ annotate }) => {
  const { client, screen, render } = start();
  await client.open(await photo(4000, 3000), true);
  const slow: Recipe = { ...DEFAULT, strength: 0.9 };
  const before = performance.now();
  await render(slow);
  const complete = performance.now() - before;

  const delays: number[] = [];
  for (let i = 0; i < 5; i++) {
    render({ ...slow, strength: 0.8 - i / 100 }).catch(() => {});
    await pause(60);
    const edited = performance.now();
    render({ ...slow, strength: 0.7 - i / 100 }).catch(() => {});
    while (screen.firstRows < edited) await pause(1);
    delays.push(screen.firstRows - edited);
  }
  delays.sort((a, b) => a - b);
  const summary = `${delays.map(Math.round).join(", ")} of ${Math.round(complete)} ms`;
  expect(delays[2], summary).toBeLessThan(complete / 4);
  await annotate(`New edit visible after ${summary}`);
  expect(screen.finished).toBe(1);
});

test("only affected stages run again", async () => {
  const { client, render } = start();
  const durations: number[] = [];
  const timed = async (recipe: Recipe) => {
    const from = performance.now();
    await render(recipe);
    durations.push(performance.now() - from);
  };
  await client.open(await photo(1600, 1200), true);
  await timed({ ...DEFAULT, saturation: 20, palette: { kind: "auto", count: 4 } });
  const recolor: Recipe["recolor"] = [[1, 2, 3, 255], [40, 50, 60, 255], [70, 80, 90, 255], [9, 9, 9, 255]];
  await timed({ ...DEFAULT, saturation: 20, palette: { kind: "auto", count: 4 }, recolor });
  expect(durations[1]).toBeLessThan(durations[0]! / 2);
});

test("exports match the screen and do not disturb it", async () => {
  const file = await photo(500, 400);
  const { client, screen, render } = start();
  await client.open(file, true);
  render(variation(1)).catch(() => {});
  const png = client.export(DEFAULT, { format: "png", compression: "default" });
  const last = render(variation(4));
  const gif = client.export({ ...DEFAULT, upscale: 2 }, { format: "gif" });
  await last;
  expect(same(screen.canvas, await fresh(file, variation(4)))).toBe(true);

  const bitmap = await createImageBitmap(await png);
  const context = new OffscreenCanvas(500, 400).getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  const expected = await fresh(file, DEFAULT);
  expect(same(context.getImageData(0, 0, 500, 400).data, expected)).toBe(true);
  expect((await gif).type).toBe("image/gif");
  expect((await createImageBitmap(await gif)).width).toBe(1000);
  expect(screen.outdated).toBe(0);
});

test("an export can be cancelled", async () => {
  const { client, screen, render } = start();
  await client.open(await photo(3000, 2000), true);
  const controller = new AbortController();
  const options = { format: "png", compression: "best" } as const;
  const exported = client.export(DEFAULT, options, { signal: controller.signal });
  setTimeout(() => controller.abort(), 30);
  await expect(exported).rejects.toMatchObject({ code: "cancelled" });
  await render({ ...DEFAULT, resize: { width: 50, height: null } });
  expect(screen.canvas.length).toBe(50 * 33 * 4);
});

test("bad input is reported and leaves the engine usable", async () => {
  const file = await photo(120, 90);
  const { client, screen, render } = start();
  const text = new Blob(["not an image"]);
  await expect(client.open(text, true)).rejects.toMatchObject({ code: "unsupported_format" });

  expect(await client.open(file, true)).toEqual({ width: 120, height: 90, animationFrames: 1 });
  await expect(render({ ...DEFAULT, contrast: 500 })).rejects.toMatchObject({
    code: "invalid_recipe",
    field: "contrast",
  });
  await expect(client.open(text, true)).rejects.toMatchObject({ code: "unsupported_format" });
  await render(DEFAULT);
  expect(same(screen.canvas, await fresh(file, DEFAULT))).toBe(true);
});

test("opening another image cancels the first", async () => {
  const { client, screen, render } = start();
  const first = client.open(await photo(2000, 1500), true);
  const second = client.open(await photo(64, 48, 2), true);
  await expect(first).rejects.toMatchObject({ code: "cancelled" });
  expect(await second).toMatchObject({ width: 64, height: 48 });
  await render(DEFAULT);
  expect(screen.canvas.length).toBe(64 * 48 * 4);
});

/** A worker whose messages are written by the test. */
class FakeWorker {
  sent: Request[] = [];
  onmessage: ((event: { data: Response }) => void) | null = null;
  postMessage(request: Request) {
    this.sent.push(request);
  }
  terminate() {}
  answer(data: Response) {
    this.onmessage?.({ data });
  }
}

test("a replaced image that still opened is undone if the next one fails", async () => {
  const worker = new FakeWorker();
  const { client } = start(worker as unknown as Worker);
  const [a, b, bad] = [new Blob(["a"]), new Blob(["b"]), new Blob(["bad"])];
  const opened = { type: "opened", width: 1, height: 1, animationFrames: 1 } as const;
  const openA = client.open(a, false);
  worker.answer({ ...opened, id: 1 });
  await openA;
  const openB = client.open(b, true);
  const openBad = client.open(bad, true);
  await expect(openB).rejects.toMatchObject({ code: "cancelled" });
  worker.answer({ ...opened, id: 2 });
  worker.answer({ type: "error", id: 3, error: { code: "decode_failed", message: "" } });
  await expect(openBad).rejects.toMatchObject({ code: "decode_failed" });
  expect(worker.sent.at(-1)).toMatchObject({ type: "open", file: a, applyExif: false });
});

test("messages about older renders are dropped", () => {
  const worker = new FakeWorker();
  const { client, screen } = start(worker as unknown as Worker);
  client.render(DEFAULT);
  screen.wanted = client.render(DEFAULT);
  const rows = { type: "rows", width: 1, height: 1, y: 0 } as const;
  const rendered = { type: "rendered" as const, palette: [], grayscale: false, durationMs: 1 };
  worker.answer({ ...rows, id: 1, pixels: new Uint8Array(4) });
  worker.answer({ ...rendered, id: 1 });
  expect([screen.canvas.length, screen.finished]).toEqual([0, 0]);
  worker.answer({ ...rows, id: 2, pixels: new Uint8Array(4) });
  worker.answer({ ...rendered, id: 2 });
  expect([screen.canvas.length, screen.finished]).toEqual([4, 1]);
});

test("a crash rejects everything that is waiting", async () => {
  const code = `onmessage = () => { throw new Error("out of memory"); }`;
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  const { client, render } = start(new Worker(url));
  const crashed = { code: "engine_crashed" };
  const rendered = expect(render(DEFAULT)).rejects.toMatchObject(crashed);
  await expect(client.open(new Blob(), true)).rejects.toMatchObject(crashed);
  await rendered;
  await expect(client.open(new Blob(), true)).rejects.toMatchObject(crashed);
});
