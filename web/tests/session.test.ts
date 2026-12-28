// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, expect, inject, test } from "vitest";
import { createWorker, EngineClient } from "../src/session/engine-client";
import { createSession, type Session } from "../src/session/session";
import type { Recipe, SessionState } from "../src/session/types";
import avif from "./fixtures/small.avif?url";
import type { Request, Start } from "../src/worker/protocol";
import { IMAGE, pause, photo, same } from "./helpers";

const remote = inject("remote");
const COLORS: Recipe["palette"] = {
  kind: "fixed",
  colors: [[0, 0, 0], [200, 30, 40], [90, 220, 120], [255, 255, 255]],
};

const sessions: Session[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
});

async function start() {
  const workers: Worker[] = [];
  const options = { crashOnOpen: false };
  const session = await createSession({
    createWorker: () => {
      const worker = createWorker();
      const post = worker.postMessage.bind(worker);
      worker.postMessage = (message: Request | Start) => {
        post(message);
        if (message.type !== "open" || !options.crashOnOpen) return;
        options.crashOnOpen = false;
        queueMicrotask(() => worker.dispatchEvent(new ErrorEvent("error")));
      };
      workers.push(worker);
      return worker;
    },
  });
  sessions.push(session);
  /** What the interface would show. */
  const screen = { pixels: new Uint8ClampedArray(), renders: 0, renderIds: new Set<number>() };
  session.subscribe((event) => {
    if (event.type === "rows") {
      const { width, height } = session.state.outputSize!;
      expect(event.rows.width).toBe(width);
      screen.renderIds.add(event.renderId);
      if (screen.pixels.length !== width * height * 4) {
        screen.pixels = new Uint8ClampedArray(width * height * 4);
      }
      screen.pixels.set(event.rows.data, event.y * width * 4);
    }
    if (event.type === "rendered") screen.renders++;
  });
  return { session, screen, options, crash: () => workers.at(-1)!.dispatchEvent(new ErrorEvent("error")) };
}

function until(session: Session, condition: (state: SessionState) => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (condition(session.state)) return resolve();
    const stop = session.subscribe((event) => {
      if (event.type !== "state" || !condition(event.state)) return;
      stop();
      resolve();
    });
  });
}

const ready = (session: Session) => until(session, (state) => state.status === "ready");
const file = async (name: string, width = 120, height = 90, seed = 1) =>
  new File([await photo(width, height, seed)], name, { type: "image/png" });
const source = (session: Session) => {
  const { document } = session.state;
  return document.mode === "single" ? document.source : null;
};

/** The right pixels, from an engine that did nothing else. */
async function fresh(session: Session, image: Blob, recipe: Recipe) {
  let pixels = new Uint8ClampedArray();
  let done!: () => void;
  const finished = new Promise<void>((resolve) => (done = resolve));
  const client = new EngineClient(
    {
      rows(_id, y, rows, width, height) {
        if (y === 0) pixels = new Uint8ClampedArray(width * height * 4);
        pixels.set(rows.data, y * width * 4);
      },
      rendered: () => done(),
      error: (_id, error) => expect.fail(error.message),
    },
    session.core.module,
  );
  await client.open(image, IMAGE);
  client.render(recipe);
  await finished;
  client.dispose();
  return pixels;
}

test("opening, editing, and undoing", async () => {
  const { session, screen } = await start();
  expect(session.state).toMatchObject({ status: "empty", canUndo: false, sourceSize: null });

  // Settings made before an image is open are kept.
  expect(session.apply({ palette: COLORS })).toBeNull();
  const image = await file("a.png");
  const result = await session.openFiles([image]);
  expect(result).toEqual({ opened: 1, notOpened: [], animationFrames: 1, failed: [] });
  await ready(session);
  expect(source(session)).toMatchObject({ name: "a.png", applyExif: true });
  expect(session.state).toMatchObject({
    sourceSize: { width: 120, height: 90 },
    outputSize: { width: 120, height: 90 },
    resolvedPalette: COLORS.kind === "fixed" && COLORS.colors,
    grayscaleActive: false,
  });
  const before = screen.pixels.slice();
  expect(same(before, await fresh(session, image, session.state.document.recipe))).toBe(true);

  session.apply({ resize: { width: 60, height: null } });
  expect(session.state.outputSize).toEqual({ width: 60, height: 45 });
  await ready(session);
  session.undo();
  await ready(session);
  expect(same(screen.pixels, before)).toBe(true);
  expect(session.state.canRedo).toBe(true);
  session.redo();
  expect(session.state.document.recipe.resize.width).toBe(60);
  session.undo();
  session.undo();
  expect(session.state).toMatchObject({ status: "empty", sourceSize: null });
  session.undo();
  expect(session.state.document.recipe).toBe(session.core.defaultRecipe);
  expect(session.state.canUndo).toBe(false);
});

test("a drag is one step", async () => {
  const { session, screen } = await start();
  await session.openFiles([await file("a.png", 500, 400)]);
  await ready(session);
  for (let contrast = 1; contrast <= 30; contrast++) {
    session.preview({ contrast });
    await pause(3);
  }
  session.preview({ brightness: 5 });
  expect(session.state.document.recipe).toMatchObject({ contrast: 30, brightness: 5 });
  await ready(session);
  const renders = screen.renderIds.size;
  expect(renders).toBeGreaterThan(2);
  session.commit();
  await pause(50);
  expect(screen.renderIds.size).toBe(renders); // It was already shown.
  session.undo();
  expect(session.state.document.recipe).toMatchObject({ contrast: 0, brightness: 0 });

  // Undo during a drag only cancels the drag.
  session.redo();
  session.preview({ contrast: 70 });
  expect(session.state.canUndo).toBe(true);
  session.undo();
  expect(session.state.document.recipe.contrast).toBe(30);
  session.preview({ contrast: 80 });
  session.cancelPreview();
  expect(session.state.document.recipe.contrast).toBe(30);

  // Going back to the start leaves no step.
  session.undo();
  session.preview({ contrast: 10 });
  session.preview({ contrast: 0 });
  session.commit();
  expect(session.state.canRedo).toBe(true);
});

test("a fast drag keeps updating the image", async ({ annotate }) => {
  const { session, screen } = await start();
  const report: string[] = [];
  for (const [width, height] of [[1920, 1080], [4000, 3000]] as const) {
    await session.openFiles([await file("a.png", width, height)]);
    session.apply({ palette: COLORS });
    await ready(session);
    // The rows of the image that changed during one second.
    let updated = 0;
    const stop = session.subscribe((event) => {
      if (event.type === "rows") updated += event.rows.height;
    });
    const before = screen.renders;
    const end = performance.now() + 1000;
    for (let i = 1; performance.now() < end; i++) {
      session.preview({ saturation: i % 100 });
      await pause(8);
    }
    stop();
    report.push(`${width}x${height}: ${(updated / height).toFixed(1)} images' worth of rows, ` +
      `${screen.renders - before} complete`);
    expect(updated / height).toBeGreaterThan(0.2);
    session.commit();
    const last = session.state.document.recipe;
    await ready(session);
    expect(session.state.document.recipe).toBe(last);
  }
  await annotate(report.join("; "));
});

test("invalid settings change nothing", async () => {
  const { session } = await start();
  await session.openFiles([await file("a.png")]);
  await ready(session);
  const { state } = session;
  expect(session.apply({ contrast: 500 })).toMatchObject({ code: "invalid_recipe", field: "contrast" });
  expect(session.preview({ strength: Number.NaN })?.code).toBe("invalid_recipe");
  expect(session.apply({ palette: { kind: "auto", count: 4 }, recolor: [[1, 2, 3, 4]] })?.field).toBe("recolor");
  expect(session.apply({ method: { kind: "bayer", x: 3, y: 4 } })?.code).toBe("invalid_matrix");
  // This depends on the shape of the image.
  expect(session.apply({ resize: { width: 30_000, height: null } })?.code).toBe("image_too_large");
  expect(session.state).toBe(state);
});

test("changing only the export size does not render again", async () => {
  const { session, screen } = await start();
  await session.openFiles([await file("a.png")]);
  await ready(session);
  session.apply({ upscale: 3 });
  await pause(50);
  expect([screen.renders, session.state.canUndo]).toEqual([1, true]);
  const bitmap = await createImageBitmap(await session.export({ format: "gif" }));
  expect([bitmap.width, bitmap.height]).toEqual([360, 270]);
});

test("several files open the first readable one", async () => {
  const { session } = await start();
  const [good, extra] = [await file("good.png"), await file("extra.png", 50, 50, 2)];
  const bad = new File(["nope"], "bad.txt");
  const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'], "a.svg");
  const result = await session.openFiles([bad, svg, good, extra]);
  expect(result).toMatchObject({ opened: 1, notOpened: [extra] });
  expect(result.failed.map((f) => [f.name, f.error.code])).toEqual([
    ["bad.txt", "unsupported_format"],
    ["a.svg", "unsupported_format"],
  ]);
  expect(session.state.document.mode).toBe("single");
  await ready(session);

  const { document } = session.state;
  expect(await session.openFiles([bad])).toMatchObject({ opened: 0 });
  await ready(session);
  expect(session.state.document).toBe(document);
});

test("opening resets only the size, and undo brings the old image back", async () => {
  const { session, screen } = await start();
  const [a, b] = [await file("a.png"), await file("b.png", 70, 50, 3)];
  await session.openFiles([a]);
  session.apply({ palette: COLORS, contrast: 20, resize: { width: 30, height: 30 } });
  await ready(session);
  const first = screen.pixels.slice();
  await session.openFiles([b]);
  await ready(session);
  expect(session.state.document.recipe).toMatchObject({
    contrast: 20,
    resize: { width: null, height: null },
  });
  expect(session.state.outputSize).toEqual({ width: 70, height: 50 });
  session.undo();
  await ready(session);
  expect(same(screen.pixels, first)).toBe(true);
});

test("a newer import replaces an unfinished one", async () => {
  const { session } = await start();
  const [bigFile, smallFile] = [await file("big.png", 2000, 1500), await file("small.png", 40, 30)];
  await session.openFiles([await file("a.png")]);
  const slow = session.openUrl(`${remote}/slow.png`);
  // Editing still works while waiting for the network.
  session.apply({ contrast: 10 });
  const big = session.openFiles([bigFile]);
  await expect(slow).rejects.toMatchObject({ code: "cancelled" });
  const small = session.openFiles([smallFile]);
  await expect(big).rejects.toMatchObject({ code: "cancelled" });
  await small;
  await ready(session);
  expect(source(session)?.name).toBe("small.png");
  expect(session.state.sourceSize).toEqual({ width: 40, height: 30 });
  session.undo();
  expect([source(session)?.name, session.state.document.recipe.contrast]).toEqual(["a.png", 10]);
});

test("images from an address", async () => {
  const { session } = await start();
  expect(await session.openUrl(`${remote}/some%20cat.png?size=2`)).toMatchObject({ opened: 1 });
  await ready(session);
  expect(source(session)?.name).toBe("some cat.png");
  expect(session.state.sourceSize).toEqual({ width: 3, height: 2 });

  const failure = async (url: string) => (await session.openUrl(url)).failed[0]?.error;
  expect((await failure(`${remote}/blocked.png`))?.code).toBe("fetch_blocked");
  expect(await failure(`${remote}/missing.png`)).toMatchObject({
    code: "fetch_http_error",
    message: "The site answered with error 404. Check the address.",
  });
  expect((await failure("javascript:alert(1)"))?.code).toBe("fetch_blocked");
  expect((await failure("cat.png"))?.code).toBe("fetch_blocked");
  expect(source(session)?.name).toBe("some cat.png");
});

test("pasting", async () => {
  const { session } = await start();
  const paste = (fill: (data: DataTransfer) => void) => {
    const data = new DataTransfer();
    fill(data);
    return session.openPaste(data);
  };
  const image = await file("image.png");
  await paste((data) => data.items.add(image));
  expect(source(session)?.name).toBe("pasted-1");
  await paste((data) => data.setData("text/plain", ` ${remote}/cat.png\n`));
  expect(source(session)?.name).toBe("cat.png");
  const dataUrl = "data:image/gif;base64,R0lGODdhAQABAIABAP8AAAAAACwAAAAAAQABAAACAkQBADs=";
  expect(await paste((data) => data.setData("text/plain", dataUrl))).toMatchObject({ opened: 1 });
  expect(source(session)?.name).toBe("image");
  await paste((data) => data.items.add(image));
  expect(source(session)?.name).toBe("pasted-2");
  const nothing = await paste((data) => data.setData("text/plain", "hello"));
  expect(nothing).toMatchObject({ opened: 0, failed: [{ error: { code: "no_image_in_paste" } }] });
});

test("formats that only the browser can read", async () => {
  const { session } = await start();
  const blob = await (await fetch(avif)).blob();
  const result = await session.openFiles([new File([blob], "small.avif")]);
  expect(result).toMatchObject({ opened: 1, failed: [] });
  const { data, width } = await session.renderSource();
  expect([width, data.length]).toEqual([16, 16 * 8 * 4]);
  expect([...data.slice(0, 4)]).toEqual([255, 0, 0, 255]);
  expect([...data.slice(15 * 4, 16 * 4)]).toEqual([0, 0, 255, 255]);
  expect(data.at(-1)).toBe(0);
});

test("turning by EXIF can be switched off and undone", async () => {
  const { session } = await start();
  const canvas = new OffscreenCanvas(40, 20);
  canvas.getContext("2d")!.fillRect(0, 0, 20, 20);
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg" })).arrayBuffer());
  const tiff = [73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 18, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0];
  const exif = [69, 120, 105, 102, 0, 0, ...tiff];
  const turned = [
    jpeg.slice(0, 2),
    new Uint8Array([255, 225, 0, exif.length + 2, ...exif]),
    jpeg.slice(2),
  ];
  await session.openFiles([new File(turned, "photo.jpg")]);
  expect(session.state.sourceSize).toEqual({ width: 20, height: 40 });
  session.setApplyExif(false);
  await ready(session);
  expect(session.state.outputSize).toEqual({ width: 40, height: 20 });
  session.undo();
  await ready(session);
  expect(session.state.outputSize).toEqual({ width: 20, height: 40 });
});

test("exports use recorded settings and can be cancelled", async () => {
  const { session, screen } = await start();
  await session.openFiles([await file("a.png", 300, 200)]);
  await ready(session);
  const recorded = screen.pixels.slice();
  session.preview({ contrast: 90 });
  const png = await session.export({ format: "png", compression: "default" });
  const context = new OffscreenCanvas(300, 200).getContext("2d")!;
  context.drawImage(await createImageBitmap(png), 0, 0);
  expect(same(context.getImageData(0, 0, 300, 200).data, recorded)).toBe(true);
  session.cancelPreview();

  await session.openFiles([await file("big.png", 3000, 2000)]);
  const big = session.export({ format: "png", compression: "best" });
  await pause(20);
  session.cancelExport();
  await expect(big).rejects.toMatchObject({ code: "cancelled" });
  // Waits for the image to be opened again.
  session.undo();
  expect(session.state.status).toBe("loading");
  expect((await createImageBitmap(await session.export({ format: "gif" }))).width).toBe(300);
});

test("tone strips", async () => {
  const { session } = await start();
  const { method } = session.core.defaultRecipe;
  const options = { width: 64, height: 8, recolor: null, method, strength: 1 };
  const ramp = await session.renderRamp({ ...options, palette: [[0, 0, 0], [255, 255, 255]] });
  expect([ramp.width, ramp.height]).toEqual([64, 8]);
  const white = (from: number) =>
    ramp.data.filter((v, i) => i % 4 === 0 && (i / 4) % 64 >= from && (i / 4) % 64 < from + 16 && v > 0).length;
  expect(white(0)).toBeLessThan(white(48));
  await expect(session.renderRamp({ ...options, palette: [] })).rejects.toMatchObject({
    code: "invalid_recipe",
  });
});

test("text input and lists", async () => {
  const { core } = (await start()).session;
  expect(core.parsePalette("red #0F0 7 1,2,3,4", true)).toEqual([
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [7, 7, 7, 255],
    [1, 2, 3, 4],
  ]);
  const thrown = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      return error;
    }
    return null;
  };
  expect(thrown(() => core.parsePalette("nope", true))).toMatchObject({ code: "invalid_color" });
  expect(core.parseMatrix("diffusion", "[[0, 0.5], [0.5, 0]]")).toEqual([[0, 0.5], [0.5, 0]]);
  expect(thrown(() => core.parseMatrix("ordered", "[[1]]"))).toMatchObject({ code: "invalid_matrix" });
  for (const { id } of core.matrices.ordered) {
    const recipe: Recipe = { ...core.defaultRecipe, method: { kind: "ordered", matrix: id } };
    expect(core.checkRecipe(recipe, { width: 4, height: 2 })).toMatchObject({ width: 4, height: 2 });
  }
  expect(core.matrices.diffusion.map((m) => m.id)).toContain("FloydSteinberg");
});

test("one crash is repaired, and a second is reported", async () => {
  const { session, screen, crash } = await start();
  const image = await file("a.png");
  await session.openFiles([image]);
  session.apply({ contrast: 5 });
  await ready(session);
  const before = screen.pixels.slice();
  screen.pixels.fill(0);
  crash();
  expect(session.state).toMatchObject({ status: "loading", error: null, canUndo: true });
  await ready(session);
  expect(same(screen.pixels, before)).toBe(true);

  crash();
  expect(session.state).toMatchObject({ status: "error", error: { code: "engine_crashed" } });
  await expect(session.export({ format: "gif" })).rejects.toMatchObject({ code: "engine_crashed" });
  // Another state of the document gets a new chance.
  session.undo();
  await ready(session);
  expect(session.state.error).toBeNull();
  expect((await session.export({ format: "gif" })).size).toBeGreaterThan(0);
});

test("a crash while importing leaves the open image", async () => {
  const { session, options } = await start();
  await session.openFiles([await file("a.png")]);
  await ready(session);
  const { document } = session.state;
  options.crashOnOpen = true;
  const result = await session.openFiles([await file("bad.png")]);
  expect(result).toMatchObject({ opened: 0, failed: [{ error: { code: "engine_crashed" } }] });
  await ready(session);
  expect(session.state.document).toBe(document);

  // The next file is tried with a new engine.
  options.crashOnOpen = true;
  const files = [await file("bad.png"), await file("good.png", 50, 40)];
  expect(await session.openFiles(files)).toMatchObject({ opened: 1, failed: [{ name: "bad.png" }] });
  await ready(session);
  expect(source(session)?.name).toBe("good.png");
});

test("random actions always return to identical states", { timeout: 60_000 }, async () => {
  const { session, screen } = await start();
  let seed = 7;
  const random = (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % n;
  };
  const images = [await file("a.png"), await file("b.png", 80, 60, 2)];
  // A plain model of what history should do.
  let states = [session.state.document];
  let at = 0;
  const now = () => session.state.document;
  const recorded = () => {
    if (now() === states[at]) return;
    states = [...states.slice(0, at + 1), now()];
    at++;
  };
  for (let i = 0; i < 1000; i++) {
    switch (random(8)) {
      case 0:
        if (i % 5 === 0) {
          await session.openFiles([images[random(2)]!]);
          recorded();
        }
        break;
      case 1:
      case 2:
        session.undo();
        at = Math.max(0, at - 1);
        break;
      case 3:
        session.redo();
        at = Math.min(states.length - 1, at + 1);
        break;
      case 4:
        for (let n = 0; n < 3; n++) session.preview({ brightness: random(50) });
        if (random(2)) {
          session.commit();
          recorded();
        } else session.undo();
        break;
      case 5:
        session.apply({ palette: random(2) ? COLORS : { kind: "auto", count: 8 } });
        recorded();
        break;
      default:
        session.apply({ contrast: random(20), saturation: random(20) });
        recorded();
    }
    if (now() !== states[at]) expect.fail(`wrong state after step ${i}`);
    if (random(4) === 0) await pause(random(4));
  }
  if (!source(session)) await session.openFiles([images[0]!]);
  await ready(session);
  const image = images.find((f) => f.name === source(session)!.name)!;
  expect(same(screen.pixels, await fresh(session, image, now().recipe))).toBe(true);
});

test("edits are quick on the main thread", async ({ annotate }) => {
  const { session } = await start();
  await session.openFiles([await file("a.png", 1000, 800)]);
  const times: number[] = [];
  for (let i = 0; i < 200; i++) {
    const before = performance.now();
    session.preview({ contrast: i / 4, palette: COLORS });
    times.push(performance.now() - before);
    await pause(1);
  }
  times.sort((a, b) => a - b);
  await annotate(`One edit takes ${times[100]!.toFixed(1)} ms, and at most ${times[199]!.toFixed(1)} ms`);
  expect(times[190]).toBeLessThan(16);
});
