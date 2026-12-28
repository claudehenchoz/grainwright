// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, expect, inject, test } from "vitest";
import { commands } from "vitest/browser";
import { createWorker } from "../src/session/engine-client";
import { createSession, type Session } from "../src/session/session";
import type { Document, Recipe, SessionEvent } from "../src/session/types";
import { fileNames, zip } from "../src/session/zip";
import { pause, photo, same } from "./helpers";

const COLORS: Recipe["palette"] = {
  kind: "fixed",
  colors: [[0, 0, 0], [200, 30, 40], [90, 220, 120], [255, 255, 255]],
};
const NOISE: Recipe["method"] = {
  kind: "random",
  seed: 5,
  varyPerFrame: true,
  range: { mode: "uniform", min: -0.5, max: 0.5 },
};
const PNG = { output: "files", image: { format: "png", compression: "fast" } } as const;
const GIF = { output: "animation", timing: { fps: 10 }, plays: 0 } as const;

const sessions: Session[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
});

async function start(poolSize?: number) {
  const workers: Worker[] = [];
  const make = () => {
    const worker = createWorker();
    workers.push(worker);
    return worker;
  };
  const session = await createSession({ createWorker: make, poolSize });
  sessions.push(session);
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  return { session, workers, events };
}

async function until(session: Session, condition: () => boolean): Promise<void> {
  if (condition()) return;
  await new Promise<void>((resolve) => {
    const stop = session.subscribe(() => {
      if (!condition()) return;
      stop();
      resolve();
    });
  });
}

const statuses = (session: Session) => Object.values(session.state.frameStatus);
const applied = (session: Session) =>
  until(session, () => statuses(session).every((status) => status === "done"));
const file = async (name: string, width = 60, height = 40, seed = 1) =>
  new File([await photo(width, height, seed)], name, { type: "image/png" });
const files = (count: number) =>
  Promise.all(Array.from({ length: count }, (_, i) => file(`${i + 1}.png`, 60, 40, i + 1)));

function batch(session: Session) {
  const { document } = session.state;
  if (document.mode !== "batch") throw new Error("not a batch");
  return document;
}
const ids = (session: Session) => batch(session).frames.map((frame) => frame.id);
const names = (session: Session) => batch(session).frames.map((frame) => frame.source.name);

async function pixels(image: Blob) {
  const bitmap = await createImageBitmap(image);
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height);
}

/** Reads a ZIP through its directory at the end, as other programs do. */
async function unzip(archive: Blob) {
  const view = new DataView(await archive.arrayBuffer());
  const end = view.byteLength - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  let at = view.getUint32(end + 16, true);
  expect(at + view.getUint32(end + 12, true)).toBe(end);
  return Array.from({ length: view.getUint16(end + 10, true) }, () => {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const size = view.getUint32(at + 24, true);
    const length = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(view.buffer, at + 46, length));
    const local = view.getUint32(at + 42, true);
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    expect(view.getUint32(local + 14, true)).toBe(view.getUint32(at + 16, true));
    at += 46 + length;
    const data = local + 30 + length;
    return { name, file: archive.slice(data, data + size) };
  });
}

/** Opens a GIF as a batch, which gives access to all its frames. */
async function frames(animation: Blob) {
  const { session } = await start();
  await session.openFiles([new File([animation], "cat.gif")]);
  await session.startBatch();
  return session;
}

test("a batch from start to both kinds of export", async () => {
  const { session, events } = await start();
  const images = await files(4);
  const opened = await session.openFiles(images.slice(0, 2));
  expect([opened.notOpened, session.state.document.mode]).toEqual([[images[1]], "single"]);
  session.apply({ palette: COLORS, method: NOISE });
  expect(await session.startBatch(images.slice(1))).toMatchObject({ opened: 4, failed: [] });
  expect(names(session)).toEqual(["1.png", "2.png", "3.png", "4.png"]);
  expect(session.state).toMatchObject({ needsApply: true, selectedFrameId: ids(session)[0] });
  expect(statuses(session)).toEqual(Array(4).fill("unapplied"));
  await expect(session.exportBatch(PNG)).rejects.toMatchObject({ code: "batch_not_applied" });
  await expect(session.renderFrame(ids(session)[1]!)).rejects.toMatchObject({
    code: "batch_not_applied",
  });

  session.selectFrame(ids(session)[2]!);
  session.preview({ contrast: 20 });
  session.applyToBatch(); // Includes the preview.
  expect(session.state.needsApply).toBe(false);
  expect(batch(session).applied?.contrast).toBe(20);
  await applied(session);
  const rendered = events.flatMap((e) => (e.type === "frameRendered" ? [e.frameId] : []));
  expect(rendered.sort()).toEqual(ids(session).sort());
  expect(events.filter((e) => e.type === "progress").at(-1)).toMatchObject({
    task: "apply",
    done: 4,
    total: 4,
  });

  const zipped = await unzip(await session.exportBatch(PNG));
  expect(zipped.map((entry) => entry.name)).toEqual(["1.png", "2.png", "3.png", "4.png"]);
  const animation = await session.exportBatch(GIF);
  const again = await frames(animation);
  for (const [i, id] of ids(session).entries()) {
    const frame = await session.renderFrame(id);
    expect(same((await pixels(zipped[i]!.file)).data, frame.data)).toBe(true);
    expect(same((await again.renderSource(ids(again)[i]!)).data, frame.data)).toBe(true);
    expect(batch(again).frames[i]!.source).toMatchObject({ animationFrame: i, delayCs: 10 });
  }
  expect(events.at(-1)).toMatchObject({ type: "progress", task: "export", done: 4, total: 4 });
});

test("frames match single images, with any number of workers", async () => {
  const images = [...(await files(3)), await file("4.png", 33, 71, 9)];
  const results: ImageData[][] = [];
  const settings = { palette: { kind: "auto", count: 8 }, method: NOISE, saturation: 30 } as const;
  for (const poolSize of [1, 4]) {
    const { session } = await start(poolSize);
    await session.startBatch(images);
    session.apply(settings);
    session.applyToBatch();
    results.push(await Promise.all(ids(session).map((id) => session.renderFrame(id))));
  }
  const { session } = await start();
  for (const [i, image] of images.entries()) {
    expect(same(results[0]![i]!.data, results[1]![i]!.data)).toBe(true);
    await session.openFiles([image]);
    // The noise of later frames continues from the seed.
    session.apply({ ...settings, method: { ...NOISE, seed: 5 + i } });
    const single = await pixels(await session.export({ format: "png", compression: "fast" }));
    expect(single.width).toBe(results[0]![i]!.width);
    expect(same(single.data, results[0]![i]!.data)).toBe(true);
  }
});

test("the selected frame shows the draft with its own noise", async () => {
  const { session } = await start();
  await session.startBatch(await files(2));
  session.apply({ palette: COLORS, method: NOISE });
  session.selectFrame(ids(session)[1]!);
  const shown = await pixels(await session.export({ format: "png", compression: "fast" }));
  session.applyToBatch();
  const frame = await session.renderFrame(ids(session)[1]!);
  expect(same(shown.data, frame.data)).toBe(true);
  session.apply({ contrast: 50 });
  expect(session.state.needsApply).toBe(true);
  // The other frames, and what is applied, stay the same.
  expect(same((await session.renderFrame(ids(session)[1]!)).data, frame.data)).toBe(true);
});

test("every batch action can be undone", async () => {
  const { session } = await start();
  const images = await files(4);
  await session.openFiles([images[0]!]);
  const documents: Document[] = [session.state.document];
  const did = () => {
    expect(session.state.document).not.toBe(documents.at(-1));
    documents.push(session.state.document);
  };
  await session.startBatch(images.slice(1, 3));
  did();
  session.applyToBatch();
  did();
  await session.openFiles([images[3]!, images[0]!]);
  did();
  expect(names(session)).toEqual(["1.png", "2.png", "3.png", "4.png", "1.png"]);
  const [a, b, c, d, e] = ids(session) as [string, string, string, string, string];
  session.moveFrames([d, b], 0);
  did();
  expect(ids(session)).toEqual([b, d, a, c, e]);
  session.moveFrames([b], 3);
  did();
  expect(ids(session)).toEqual([d, a, c, b, e]);
  session.selectFrame(c);
  session.removeFrames([c, b]);
  did();
  expect(session.state.selectedFrameId).toBe(a);
  session.setApplyExif(false);
  did();
  expect(batch(session).frames.every((frame) => !frame.source.applyExif)).toBe(true);
  session.leaveBatch();
  did();
  expect(session.state.document).toMatchObject({ mode: "single", source: { name: "1.png" } });
  expect(session.state).toMatchObject({ selectedFrameId: null, frameStatus: {} });

  session.undo();
  expect(session.state.selectedFrameId).toBe(a);
  session.redo();
  for (const document of documents.slice(0, -1).reverse()) {
    session.undo();
    expect(session.state.document).toBe(document);
  }
  for (const document of documents.slice(1)) {
    session.redo();
    expect(session.state.document).toBe(document);
  }
  await until(session, () => session.state.status === "ready");
  session.undo();
  await applied(session);

  // Changes that do nothing leave no step.
  const { document } = session.state;
  session.moveFrames([ids(session)[0]!], 0);
  session.removeFrames(["unknown"]);
  session.applyToBatch();
  expect(session.state.document).toBe(document);
  expect(() => session.removeFrames(ids(session))).toThrow("last frame");
  expect(() => session.selectFrame("unknown")).toThrow("no frame");
  await expect(async () => session.startBatch()).rejects.toThrow("already open");
});

test("animated GIFs become frames", async () => {
  const { session } = await start();
  await session.startBatch(await files(5));
  session.apply({ palette: { kind: "auto", count: 16 }, upscale: 2 });
  session.applyToBatch();
  const animation = await session.exportBatch({ ...GIF, timing: { fps: 30 } });

  const other = (await start()).session;
  const cat = new File([animation], "cat.gif");
  expect(await other.openFiles([cat])).toMatchObject({ opened: 1, animationFrames: 5 });
  expect(await other.startBatch([await file("still.png", 120, 80)])).toMatchObject({ opened: 6 });
  expect(await other.openFiles([cat])).toMatchObject({ opened: 5, animationFrames: 1 });
  expect(batch(other).frames.map(({ source }) => source.delayCs)).toEqual([
    3, 3, 3, 3, 3, null, 3, 3, 3, 3, 3,
  ]);
  other.apply({ palette: COLORS });
  other.applyToBatch();
  await expect(
    other.exportBatch({ output: "animation", timing: "source", plays: 1 }),
  ).rejects.toMatchObject({ code: "missing_frame_delay", frames: [ids(other)[5]] });
  const entries = await unzip(await other.exportBatch(PNG));
  expect(entries.map(({ name }) => name)).toEqual([
    "cat-001.png",
    "cat-002.png",
    "cat-003.png",
    "cat-004.png",
    "cat-005.png",
    "still.png",
    "cat-001 (2).png",
    "cat-002 (2).png",
    "cat-003 (2).png",
    "cat-004 (2).png",
    "cat-005 (2).png",
  ]);
  other.removeFrames([ids(other)[5]!]);
  const copy = await frames(
    await other.exportBatch({ output: "animation", timing: "source", plays: 3 }),
  );
  expect(batch(copy).frames.map(({ source }) => source.delayCs)).toEqual(Array(10).fill(3));

  // Frames in any order, the selected one and small ones.
  for (const at of [4, 1, 2]) {
    const id = ids(session)[at]!;
    const other_id = ids(other)[at]!;
    other.selectFrame(other_id);
    const large = await other.renderSource();
    expect([large.width, large.height]).toEqual([120, 80]);
    const small = await session.renderFrame(id);
    for (const [x, y] of [[0, 0], [30, 20], [59, 39]] as const) {
      const from = (y * 60 + x) * 4;
      const to = (y * 2 * 120 + x * 2) * 4;
      expect([...large.data.slice(to, to + 4)]).toEqual([...small.data.slice(from, from + 4)]);
    }
    const thumbnail = await other.renderThumbnail(other_id, 30);
    expect([thumbnail.width, thumbnail.height]).toEqual([30, 20]);
  }

  // A frame that is taken out of a batch stays one frame.
  other.leaveBatch();
  expect(await other.startBatch()).toMatchObject({ opened: 1 });
});

test("failing frames are named and do not stop others", async () => {
  const { session } = await start();
  // This width makes the tall image far too high.
  await session.startBatch([await file("wide.png", 90, 3), await file("tall.png", 3, 90, 2)]);
  await session.openFiles([new File(["nope"], "bad.txt"), await file("wide2.png", 90, 3, 3)]);
  expect(names(session)).toEqual(["wide.png", "tall.png", "wide2.png"]);
  session.apply({ resize: { width: 3000, height: null } });
  session.applyToBatch();
  await until(session, () => !statuses(session).includes("queued"));
  expect(statuses(session)).toEqual(["done", "error", "done"]);
  const tall = ids(session)[1]!;
  expect(session.state.frameErrors[tall]?.code).toBe("image_too_large");
  for (const options of [PNG, GIF]) {
    const error = await session.exportBatch(options).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "image_too_large", frames: [tall] });
    expect((error as Error).message).toMatch(/^Frame 2, tall\.png: /);
  }
  session.removeFrames([tall]);
  expect((await unzip(await session.exportBatch(PNG))).length).toBe(2);
});

test("a damaged frame spoils only the frames that build on it", async () => {
  const { session } = await start();
  await session.startBatch(await files(4));
  session.apply({ palette: COLORS });
  session.applyToBatch();
  const bytes = new Uint8Array(await (await session.exportBatch(GIF)).arrayBuffer());
  // The start of each 60x40 image. The pixel data follows after two more bytes.
  const marker = [0x2c, 0, 0, 0, 0, 60, 0, 40, 0];
  const starts = [...bytes.keys()].filter((at) => marker.every((v, i) => bytes[at + i] === v));
  expect(starts.length).toBe(4);
  const data = starts[2]! + marker.length + 2;
  bytes.fill(255, data + 1, data + 1 + bytes[data]!);

  const damaged = await frames(new Blob([bytes]));
  expect(ids(damaged).length).toBe(4);
  damaged.applyToBatch();
  await until(damaged, () => !statuses(damaged).includes("queued"));
  expect(statuses(damaged)).toEqual(["done", "done", "error", "error"]);
  await expect(damaged.exportBatch(PNG)).rejects.toMatchObject({ code: "decode_failed" });
});

test("only the given address is requested from other sites", async () => {
  await commands.watchRequests();
  const address = `${inject("remote")}/cat.png`;
  const { session } = await start();
  await session.openFiles([await file("a.png")]);
  await session.openUrl(address);
  await session.startBatch(await files(2));
  session.applyToBatch();
  await session.exportBatch(PNG);
  await session.renderThumbnail(ids(session)[0]!, 20);
  const urls = await commands.requests();
  const others = urls.filter((url) => /^https?:/.test(url) && !url.startsWith(location.origin));
  // Also shows that requests are seen at all.
  expect(others.filter((url) => url === address)).toEqual([address]);
  // Other test files that run at the same time use the same test server.
  expect(others.filter((url) => !url.startsWith(inject("remote")))).toEqual([]);
});

test("animations need equal sizes and valid timing", async () => {
  const { session } = await start();
  const images = [await file("a.png"), await file("b.png", 61, 40, 2), await file("c.png")];
  await session.startBatch(images);
  session.applyToBatch();
  await expect(session.exportBatch(GIF)).rejects.toMatchObject({
    code: "frame_size_mismatch",
    frames: [ids(session)[1]],
  });
  await expect(session.exportBatch({ ...GIF, timing: { fps: 0 } })).rejects.toMatchObject({
    code: "invalid_recipe",
    field: "fps",
  });
  await expect(session.exportBatch({ ...GIF, plays: -1 })).rejects.toMatchObject({
    field: "plays",
  });
  session.apply({ resize: { width: 50, height: 50 } });
  await expect(session.exportBatch(GIF)).rejects.toMatchObject({ code: "batch_not_applied" });
  session.applyToBatch();
  expect((await session.exportBatch(GIF)).type).toBe("image/gif");
});

test("crashed workers are replaced", async () => {
  const { session, workers } = await start(1);
  await session.startBatch(await files(3));
  const main = workers[0]!;
  const crash = () => {
    const worker = workers.at(-1)!;
    expect(worker).not.toBe(main);
    worker.dispatchEvent(new ErrorEvent("error", { message: "test" }));
  };
  session.applyToBatch();
  crash();
  await applied(session);
  await pause(50); // Until the worker is ready for more.
  session.apply({ contrast: 10 });
  session.applyToBatch();
  crash();
  crash(); // The second time on the same frame.
  await until(session, () => !statuses(session).includes("queued"));
  expect(statuses(session)).toEqual(["error", "done", "done"]);
  // Applying again tries again.
  session.applyToBatch();
  await applied(session);
  expect(session.state.frameErrors).toEqual({});
});

test("exports can be cancelled, and changes stop old work", async () => {
  const { session } = await start();
  const images = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => file(`${n}.png`, 900, 700, n)));
  await session.startBatch(images);
  for (let contrast = 1; contrast < 8; contrast++) {
    session.apply({ contrast, palette: COLORS });
    session.applyToBatch();
  }
  for (const options of [PNG, GIF]) {
    const running = session.exportBatch(options);
    await until(session, () => statuses(session).includes("done"));
    session.cancelExport();
    await expect(running).rejects.toMatchObject({ code: "cancelled" });
  }
  await applied(session);
  // Undo returns to results that are still in memory.
  session.undo();
  session.undo();
  session.redo();
  session.redo();
  expect(statuses(session)).toEqual(Array(6).fill("done"));
  expect((await unzip(await session.exportBatch(PNG))).length).toBe(6);

  // Leaving during an import cancels it.
  const adding = session.openFiles(images);
  session.leaveBatch();
  await expect(adding).rejects.toMatchObject({ code: "cancelled" });
  expect(session.state.document.mode).toBe("single");
});

test("imports into a batch are queued", async () => {
  const { session, events } = await start();
  await session.startBatch(await files(1));
  const [slow, quick] = [await file("slow.png", 1500, 1200), await file("quick.png", 20, 20)];
  const [first, second] = await Promise.all([
    session.openFiles([slow, new File(["nope"], "bad.txt")]),
    session.openFiles([quick]),
  ]);
  expect(first).toMatchObject({ opened: 1, failed: [{ name: "bad.txt" }] });
  expect(second).toMatchObject({ opened: 1 });
  expect(names(session)).toEqual(["1.png", "slow.png", "quick.png"]);
  const imports = events.flatMap((e) =>
    e.type === "progress" && e.task === "import" ? [`${e.done}/${e.total}`] : [],
  );
  expect(imports).toEqual(["0/1", "1/1", "0/2", "1/2", "2/2", "0/1", "1/1"]);
  const { document } = session.state;
  await session.openFiles([new File(["nope"], "bad.txt")]);
  expect(session.state.document).toBe(document);
});

test("file names in a ZIP are safe and different", async () => {
  const named = (name: string, animationFrame = 0, delayCs: number | null = null) => ({
    id: name,
    source: { id: name, name, animationFrame, delayCs, applyExif: true },
  });
  const list = [
    named("Cat.JPG"),
    named("cat.png"),
    named("cat (2).png"),
    named("../../etc/passwd"),
    named("a\u0000\u202eb:c.png"),
    named(".png"),
    named("photo 1.5 final.webp"),
    named("run.gif", 1233, 4),
    named("猫.png"),
  ];
  expect(fileNames(list, "gif")).toEqual([
    "Cat.gif",
    "cat (2).gif",
    "cat (2) (2).gif",
    "_.._etc_passwd.gif",
    "a__b_c.gif",
    "image.gif",
    "photo 1.5 final.gif",
    "run-1234.gif",
    "猫.gif",
  ]);
  const archive = zip([{ name: "猫.txt", file: new Blob(["123456789"]), crc: 0xcbf43926 }]);
  const [entry] = await unzip(archive);
  expect([entry!.name, await entry!.file.text()]).toEqual(["猫.txt", "123456789"]);
});

test("a larger batch", { timeout: 60_000 }, async ({ annotate }) => {
  const images = await Promise.all(
    Array.from({ length: 8 }, (_, i) => file(`${i}.png`, 1920, 1080, i + 1)),
  );
  const report: string[] = [];
  const time = async (name: string, run: () => Promise<unknown>) => {
    const before = performance.now();
    await run();
    report.push(`${name} ${((performance.now() - before) / 1000).toFixed(2)} s`);
  };
  for (const poolSize of [1, 4]) {
    const { session } = await start(poolSize);
    report.push(`${poolSize} workers:`);
    await time("import", () => session.startBatch(images));
    session.apply({ palette: COLORS });
    await time("apply", async () => {
      session.applyToBatch();
      await applied(session);
    });
    await time("ZIP", () => session.exportBatch(PNG));
    await time("GIF", () => session.exportBatch(GIF));
    session.dispose();
  }
  await annotate(report.join(" "));
});
