// SPDX-License-Identifier: GPL-3.0-or-later

import axe from "axe-core";
import { mount, unmount } from "svelte";
import { afterEach, beforeEach, expect, inject, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createWorker } from "../src/session/engine-client";
import { createSession, type Session } from "../src/session/session";
import type { SessionEvent } from "../src/session/types";
import "../src/ui/styles.css";
import Workspace from "../src/ui/Workspace.svelte";
import { pause, photo, same } from "./helpers";

let close: (() => Promise<void>) | undefined;

beforeEach(() => page.viewport(1280, 900));
afterEach(async () => {
  await close?.();
  close = undefined;
  delete document.documentElement.dataset.theme;
  vi.restoreAllMocks();
});

async function start() {
  const workers: Worker[] = [];
  /** Kinds of requests that stop the next workers. */
  const crashes: string[] = [];
  const make = () => {
    const worker = createWorker();
    const post = worker.postMessage.bind(worker);
    worker.postMessage = (message: { type: string }) => {
      post(message);
      const next = crashes.indexOf(message.type);
      if (next < 0) return;
      crashes.splice(next, 1);
      queueMicrotask(() => worker.dispatchEvent(new ErrorEvent("error")));
    };
    workers.push(worker);
    return worker;
  };
  const session = await createSession({ createWorker: make });
  const target = document.createElement("div");
  document.body.append(target);
  const component = mount(Workspace, { target, props: { session } });
  close = async () => {
    await unmount(component);
    target.remove();
  };
  await expect.element(button("Choose image")).toBeVisible();
  return { session, workers, crashes };
}

const button = (name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const radio = (name: string) => page.getByRole("radio", { name, exact: true });
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const slider = (name: string) => page.getByRole("slider", { name, exact: true });
const dialog = () => page.getByRole("dialog");
const text = (content: string | RegExp) => page.getByText(content);
const image = () => page.getByRole("img", { name: /pixels/ });
const visible = (content: string | RegExp) => expect.element(text(content).first()).toBeVisible();
const recipe = (session: Session) => session.state.document.recipe;
const ready = (session: Session) => vi.waitUntil(() => session.state.status === "ready");
const focused = () => document.activeElement as HTMLElement;

const file = async (name: string, width = 60, height = 40, seed = 1) =>
  new File([await photo(width, height, seed)], name, { type: "image/png" });
const files = (count: number) =>
  Promise.all(Array.from({ length: count }, (_, i) => file(`${i + 1}.png`, 60, 40, i + 1)));

async function animation() {
  const session = await createSession();
  await session.startBatch(await files(3));
  session.applyToBatch();
  await vi.waitUntil(() => Object.values(session.state.frameStatus).every((s) => s === "done"));
  const blob = await session.exportBatch({ output: "animation", timing: { fps: 10 }, plays: 0 });
  session.dispose();
  return new File([blob], "cat.gif", { type: "image/gif" });
}

function transfer(items: File[] | string) {
  const data = new DataTransfer();
  if (typeof items === "string") data.setData("text/plain", items);
  else for (const item of items) data.items.add(item);
  return data;
}
function paste(items: File[] | string, target: EventTarget = document.body) {
  const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
  // Firefox leaves out the files when the event is created with them.
  Object.defineProperty(event, "clipboardData", { value: transfer(items) });
  target.dispatchEvent(event);
}
function drop(items: File[]) {
  const options = { dataTransfer: transfer(items), bubbles: true, cancelable: true };
  document.body.dispatchEvent(new DragEvent("dragenter", options));
  document.body.dispatchEvent(new DragEvent("drop", options));
}

async function openImage(name = "cat.png", width = 60, height = 40) {
  const app = await start();
  drop([await file(name, width, height)]);
  await expect.element(button("Export image")).toBeVisible();
  await ready(app.session);
  return app;
}

async function openBatch(count = 3) {
  const app = await start();
  drop(await files(count));
  await button(`Start batch with all ${count}`).click();
  await expect.element(button("Export batch")).toBeVisible();
  return app;
}

/** The files that the page saves. */
function downloads() {
  const saved: { name: string; url: string }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ name: this.download, url: this.href });
  });
  return saved;
}

const reds = () => {
  const probe = document.createElement("i");
  probe.style.color = "var(--accent)";
  document.body.append(probe);
  const { color } = getComputedStyle(probe);
  probe.remove();
  return [...document.querySelectorAll<HTMLElement>("body *")].filter(
    (element) => element.checkVisibility() && getComputedStyle(element).backgroundColor === color,
  );
};

/** Checks everything that can be checked automatically on the current screen. */
async function inspect(screen: string) {
  for (const theme of ["light", "dark"]) {
    document.documentElement.dataset.theme = theme;
    // Colors take 100 ms to change.
    await pause(150);
    const { violations } = await axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
    });
    const found = violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.html).join()}`);
    expect(found, `${screen}, ${theme}`).toEqual([]);
    expect(reds().length, `red elements, ${screen}, ${theme}`).toBeLessThanOrEqual(1);
  }
  const root = document.documentElement;
  expect(root.scrollWidth, `sideways scrolling, ${screen}`).toBeLessThanOrEqual(root.clientWidth);
}

test("several images and animated GIFs stay single until the user starts a batch", async () => {
  const { session } = await start();
  const mode = () => session.state.document.mode;
  drop(await files(3));
  await visible("Opened 1.png. 2 other files were not opened.");
  expect(mode()).toBe("single");
  await expect.element(button("Start batch with all 3")).toBeVisible();

  paste(await files(2));
  await visible("Opened 1.png. 1 other file was not opened.");
  expect(mode()).toBe("single");

  drop([await animation()]);
  await visible("This GIF has 3 frames. Showing the first.");
  expect(mode()).toBe("single");
  // The notice of the image before is gone.
  expect(button(/^Start batch with/).elements()).toHaveLength(1);
  await button("Start batch with all frames").click();
  await visible("Settings shown on frame 1 only.");
  expect(session.state.document).toMatchObject({ mode: "batch", frames: { length: 3 } });

  drop(await files(2));
  await expect.element(button("Apply to all 5 frames")).toBeVisible();
  await button("Undo").click();
  await expect.element(button("Apply to all 3 frames")).toBeVisible();
  await button("Undo").click();
  await expect.element(button("Export image")).toBeVisible();
});

test("the image is shown pixel by pixel", async () => {
  const { session } = await start();
  const output = new ImageData(60, 40);
  session.subscribe((event: SessionEvent) => {
    if (event.type === "rows") output.data.set(event.rows.data, event.y * 60 * 4);
  });
  drop([await file("cat.png")]);
  await expect.element(image()).toHaveAccessibleName(
    "cat.png, 60 by 40 pixels, Floyd-Steinberg",
  );
  await ready(session);
  const canvas = image().element() as HTMLCanvasElement;
  const shown = () => {
    const at = (length: number, side: number) => Math.round((side - length) / 2);
    const context = canvas.getContext("2d")!;
    return context.getImageData(at(60, canvas.width), at(40, canvas.height), 60, 40).data;
  };
  // Small images open larger, by a whole number.
  await visible("800%");
  await button("100%").click();
  await expect.poll(() => same(shown(), output.data)).toBe(true);

  // Also after a change that is not a new render of the same size.
  await button("Original").click();
  await expect.poll(() => same(shown(), output.data)).toBe(false);
  await expect.element(button("Original")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("checkbox", { name: "Serpentine" }).click();
  await expect.element(button("Original")).toHaveAttribute("aria-pressed", "false");
  await ready(session);
  await expect.poll(() => same(shown(), output.data)).toBe(true);
});

test("import problems are explained", async () => {
  const { session } = await start();
  const remote = inject("remote");
  drop([new File(["hello"], "notes.txt")]);
  await visible("This file type is not supported. Try PNG, JPEG, WebP, GIF, BMP, or TIFF.");
  await button("Dismiss").click();
  expect(text(/not supported/).elements()).toEqual([]);

  const whole = new Uint8Array(await (await file("cat.png")).arrayBuffer());
  drop([new File([whole.slice(0, 200)], "broken.png")]);
  await visible("This image could not be read. The file may be damaged.");

  // Only the size at the start of the file is changed.
  const huge = whole.slice();
  new DataView(huge.buffer).setUint32(16, 9000);
  new DataView(huge.buffer).setUint32(20, 9000);
  const crc = crc32(huge.subarray(12, 29));
  new DataView(huge.buffer).setUint32(29, crc);
  drop([new File([huge], "huge.png")]);
  await visible(/9,000 x 9,000 pixels. The limit is 64 megapixels and 32,767 pixels per side/);

  paste("just some text");
  await visible("The clipboard does not contain an image or an image address.");

  await field("Paste image URL").fill(`${remote}/blocked.png`);
  await button("Open URL").click();
  await visible(/The site may not allow it, or the connection failed. Save the image/);
  await field("Paste image URL").fill(`${remote}/missing.png`);
  await button("Open URL").click();
  await visible("The site answered with error 404. Check the address.");
  await field("Paste image URL").fill("ftp://example.com/cat.png");
  await button("Open URL").click();
  await visible(/must start with http or https/);

  // Slow downloads say what they are doing.
  await field("Paste image URL").fill(`${remote}/slow.png`);
  await button("Open URL").click();
  const opening = `Opening ${remote}/slow.png`;
  await vi.waitUntil(() => document.body.textContent.includes(opening), { interval: 20 });
  await expect.element(button("Export image")).toBeVisible();
  expect(session.state.sourceSize).toEqual({ width: 3, height: 2 });
  expect(page.getByRole("alert").elements()).toEqual([]);

  // In a batch, the good files are used and the others listed.
  await button("Start batch").click();
  drop([new File(["no"], "a.txt"), new File(["no"], "b.txt"), ...(await files(2))]);
  await visible("2 of 4 files could not be opened.");
  await text("Show which").click();
  await visible(/^b.txt: This file type is not supported/);
  await expect.element(button("Apply to all 3 frames")).toBeVisible();
});

test("problems with settings are explained at the field", async () => {
  const { session } = await openImage();
  const before = recipe(session);
  await field("Width").fill("abc");
  await userEvent.keyboard("{Enter}");
  await visible("Enter a number.");
  await expect.element(field("Width")).toHaveValue("abc");
  await userEvent.keyboard("{Escape}");
  await expect.element(field("Width")).toHaveValue("60");
  expect(text("Enter a number.").elements()).toEqual([]);
  await field("Width").fill("40000");
  await userEvent.keyboard("{Enter}");
  await visible("Enter a number from 1 to 32,767.");
  await userEvent.keyboard("{Escape}");

  await field("Color 1, hex value").fill("nonsense");
  await userEvent.keyboard("{Enter}");
  await expect.element(field("Color 1, hex value")).toHaveAttribute("aria-invalid", "true");
  await expect.element(page.getByRole("alert")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  expect(page.getByRole("alert").elements()).toEqual([]);

  await button("Edit as text").click();
  await field("Colors, separated by spaces").fill("red");
  await button("Use these colors").click();
  await visible(/A palette needs 2 to 256 colors/);
  expect(recipe(session)).toEqual(before);
  await field("Colors, separated by spaces").fill("red 0,0,255 navy 128");
  await button("Use these colors").click();
  await expect.element(field("Color 4, hex value")).toHaveValue("808080");
  await expect.element(button("Preset: Your own colors")).toBeVisible();

  await button("Matrix: Floyd-Steinberg").click();
  await page.getByRole("option", { name: /^Custom matrix/ }).click();
  await field("Weights as JSON, one list for each row").fill("[[0, 1], [1, 2, 3]]");
  await visible("Row 2 has 3 values, but row 1 has 2.");
  await expect.element(button("Use matrix")).toBeDisabled();
  await field("Weights as JSON, one list for each row").fill("[[0, 0.5], [0.25, 0.25]]");
  await button("Use matrix").click();
  await expect.element(button("Matrix: Custom matrix")).toBeVisible();
  expect(recipe(session).method).toMatchObject({ matrix: [[0, 0.5], [0.25, 0.25]] });

  // Too large only because of the upscale.
  await field("Upscale").fill("600");
  await userEvent.keyboard("{Enter}");
  await visible(/This is too large to export/);
  await expect.element(button("Export image")).toBeDisabled();
});

test("a crash leads back with undo", async () => {
  const { session, workers, crashes } = await openImage();
  session.apply({ contrast: 10 });
  // Again as soon as the new worker opens the image.
  crashes.push("open");
  workers.at(-1)!.dispatchEvent(new ErrorEvent("error"));
  await visible(
    "These settings stopped the image engine twice. Undo the last change to continue.",
  );
  await page.getByRole("alert").getByRole("button", { name: "Undo" }).click();
  await ready(session);
  expect(recipe(session).contrast).toBe(0);
  expect(page.getByRole("alert").elements()).toEqual([]);
});

test("export problems are explained", async () => {
  const { session } = await openImage();
  // Transparent pixels need one of the 256 colors of a GIF.
  const canvas = new OffscreenCanvas(20, 20);
  canvas.getContext("2d")!.fillRect(0, 0, 10, 10);
  drop([new File([await canvas.convertToBlob()], "clear.png")]);
  await visible("clear.png");
  await ready(session);
  const grays = Array.from({ length: 256 }, (_, i) => [i, i, i] as [number, number, number]);
  session.apply({ palette: { kind: "fixed", colors: grays } });
  await visible("256 colors is the maximum.");
  await expect.element(button("Add color")).toBeDisabled();
  await button("Export image").click();
  await radio("GIF").click();
  await button("Save image").click();
  await visible(/a GIF needs one of its 256 colors for/);
  await userEvent.keyboard("{Escape}");

  // The browser runs out of memory, or anything else that is not expected.
  vi.spyOn(session, "export").mockRejectedValue({
    code: "out_of_memory",
    message: "The browser ran out of memory. Try a smaller size or fewer frames.",
  });
  await button("Export image").click();
  await button("Save image").click();
  await visible("The browser ran out of memory. Try a smaller size or fewer frames.");
});

test("sliders preview, and one change is one undo step", async () => {
  const { session } = await openImage();
  slider("Contrast").element().focus();
  await userEvent.keyboard("{ArrowRight}{ArrowRight}{Shift>}{ArrowRight}{/Shift}");
  expect(recipe(session).contrast).toBe(12);
  await expect.element(slider("Contrast")).toHaveAttribute("aria-valuetext", "12 percent");
  await expect.element(field("Contrast, exact value")).toHaveValue("12");
  await pause(600);
  await userEvent.keyboard("{ArrowRight}");
  await userEvent.tab();
  expect(recipe(session).contrast).toBe(13);
  await button("Undo").click();
  expect(recipe(session).contrast).toBe(12);
  await button("Undo").click();
  expect(recipe(session).contrast).toBe(0);
  await button("Redo").click();
  await button("Reset contrast").click();
  expect(recipe(session).contrast).toBe(0);
  expect(button("Reset contrast").elements()).toEqual([]);

  // Strength can go further than its slider.
  await field("Strength, exact value").fill("150");
  await userEvent.keyboard("{Enter}");
  expect(recipe(session).strength).toBe(1.5);
  // The app undoes a value, and the browser undoes typing.
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(recipe(session).strength).toBe(1);
  await field("Strength, exact value").fill("20");
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(session.state.canRedo).toBe(true);
  expect(recipe(session).strength).toBe(1);
});

test("size, color, and grayscale controls", async () => {
  const { session } = await openImage();
  await field("Width").fill("30");
  await userEvent.keyboard("{Enter}");
  expect(recipe(session).resize).toEqual({ width: 30, height: null });
  await expect.element(field("Height")).toHaveValue("20");
  await button("Link width and height").click();
  await field("Height").fill("50");
  await userEvent.keyboard("{Enter}");
  expect(recipe(session).resize).toEqual({ width: 30, height: 50 });
  await button("Reset size").click();
  expect(recipe(session).resize).toEqual({ width: null, height: null });

  const gray = page.getByRole("checkbox", { name: "Grayscale" });
  await expect.element(gray).toBeDisabled();
  await visible("On because the palette is gray");
  await button(/^Preset:/).click();
  await page.getByRole("option", { name: "Eight primaries" }).click();
  await expect.element(gray).toBeEnabled();
  await expect.element(slider("Saturation")).toBeEnabled();
  await gray.click();
  await expect.element(slider("Saturation")).toBeDisabled();
  await gray.click();
  await field("Saturation, exact value").fill("-100");
  await userEvent.keyboard("{Enter}");
  await expect.element(gray).toBeChecked();
  await gray.click();
  expect(recipe(session)).toMatchObject({ grayscale: false, saturation: 0 });

  // Recolor follows the palette.
  await page.getByRole("checkbox", { name: "Recolor" }).click();
  await field("Color 1 shown as, hex value").fill("123456");
  await userEvent.keyboard("{Enter}");
  await field("Color 1 opacity, percent").fill("50");
  await userEvent.keyboard("{Enter}");
  expect(recipe(session).recolor![0]).toEqual([0x12, 0x34, 0x56, 128]);
  await button("Remove color 2").click();
  await button("Add color").click();
  const { palette, recolor } = recipe(session);
  expect(palette).toMatchObject({ colors: { length: 8 } });
  expect(recolor).toHaveLength(8);

  // The last fixed palette comes back.
  await radio("From image").click();
  await expect.element(button("Keep these colors")).toBeVisible();
  await page.getByRole("combobox", { name: "Colors" }).selectOptions("4");
  await expect
    .poll(() => session.state.resolvedPalette?.length ?? 99)
    .toBeLessThanOrEqual(4);
  await radio("Fixed").click();
  expect(recipe(session)).toMatchObject({ palette, recolor });
  await radio("From image").click();
  await button("Keep these colors").click();
  expect(recipe(session)).toMatchObject({ palette: { kind: "fixed" }, recolor: null });

  // Many colors use a grid with one row.
  session.apply({
    palette: { kind: "fixed", colors: Array.from({ length: 20 }, (_, i) => [i * 9, 0, 0]) },
  });
  await button("Color 7, 360000").click();
  await field("Color 7, hex value").fill("00FF00");
  await userEvent.keyboard("{Enter}");
  await expect.element(button("Color 7, 00FF00")).toBeVisible();
});

test("methods and matrices", async () => {
  const { session } = await openImage();
  const method = () => recipe(session).method;
  // The list previews, and only Enter keeps.
  await button("Matrix: Floyd-Steinberg").click();
  await expect.element(page.getByRole("listbox", { name: "Matrix" })).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}{ArrowDown}");
  expect(method()).toMatchObject({ matrix: "JarvisJudiceNinke" });
  await userEvent.keyboard("{Escape}");
  expect(method()).toMatchObject({ matrix: "FloydSteinberg" });
  await expect.element(button("Matrix: Floyd-Steinberg")).toHaveFocus();
  await userEvent.keyboard("{Enter}{ArrowDown}{ArrowDown}{ArrowDown}{Enter}");
  await expect.element(button("Matrix: Atkinson")).toHaveFocus();
  await page.getByRole("checkbox", { name: "Serpentine" }).click();

  await radio("Bayer").click();
  await page.getByRole("combobox", { name: "Size" }).selectOptions("5x3");
  expect(method()).toEqual({ kind: "bayer", x: 5, y: 3 });
  await page.getByRole("combobox", { name: "Size" }).selectOptions("Other");
  await page.getByRole("combobox", { name: "Matrix width" }).selectOptions("32");
  expect(method()).toEqual({ kind: "bayer", x: 32, y: 4 });
  await page.getByRole("combobox", { name: "Matrix height" }).selectOptions("1");
  await page.getByRole("combobox", { name: "Matrix width" }).selectOptions("1");
  expect(method()).toEqual({ kind: "bayer", x: 1, y: 2 });

  await radio("Random").click();
  await field("Noise, minimum, percent").fill("-20");
  await userEvent.keyboard("{Enter}");
  await page.getByRole("checkbox", { name: "Separate red, green, and blue" }).click();
  await field("Green, maximum, percent").fill("12.5");
  await userEvent.keyboard("{Enter}");
  expect(method()).toMatchObject({
    range: { mode: "rgb", r: [-0.2, 0.5], g: [-0.2, 0.125], b: [-0.2, 0.5] },
  });
  await field("Seed").fill("7");
  await userEvent.keyboard("{Enter}");
  expect(method()).toMatchObject({ seed: 7 });
  await button("New seed").click();
  expect(method()).not.toMatchObject({ seed: 7 });

  await radio("Ordered").click();
  expect(text(/often distorts/).elements()).toEqual([]);
  await button(/^Preset:/).click();
  await page.getByRole("option", { name: "Eight primaries" }).click();
  await visible("Full strength often distorts color palettes.");
  await button("Set to 64%").click();
  expect(recipe(session).strength).toBe(0.64);

  // Each method remembers its settings.
  await radio("Diffusion").click();
  expect(method()).toEqual({ kind: "diffusion", matrix: "Atkinson", serpentine: false });
  expect(recipe(session).strength).toBe(1);
  await radio("Ordered").click();
  expect(recipe(session).strength).toBe(0.64);
});

test("a batch is applied, exported, and left", async () => {
  const { session } = await openBatch();
  await expect.element(field("Width")).toHaveAttribute("placeholder", "Auto");
  await button("Export batch").click();
  await expect.element(dialog()).toHaveAccessibleName("Apply your latest settings first?");
  await button("Cancel").click();
  expect(session.state.needsApply).toBe(true);
  await button("Export batch").click();
  await button("Apply and export").click();
  await expect.element(dialog()).toHaveAccessibleName("Export batch");

  const saved = downloads();
  await button("Save ZIP").click();
  await visible("Saved grainwright-batch.zip");
  expect(saved[0]!.name).toBe("grainwright-batch.zip");
  await radio("Animated GIF").click();
  await field("Frames per second").fill("33");
  await userEvent.keyboard("{Enter}");
  await visible("Plays at 33.3 frames per second.");
  await field("Frames per second").fill("90");
  await userEvent.keyboard("{Enter}");
  await visible(/Some viewers play this more slowly/);
  await button("Create GIF").click();
  await expect.element(page.getByAltText("The finished animation")).toBeVisible();
  await button("Stop").click();
  await expect
    .element(page.getByRole("img", { name: "The first frame of the finished animation" }))
    .toBeVisible();
  await button("Play").click();
  await button("Save GIF").click();
  expect(saved[1]!.name).toBe("grainwright-batch.gif");
  // A finished animation goes away when it no longer matches.
  await page.getByRole("combobox", { name: "Repeat" }).selectOptions("Once");
  await expect.element(button("Create GIF")).toBeVisible();
  await button("Close").click();

  await visible("All 3 frames use these settings.");
  await field("Contrast, exact value").fill("20");
  await userEvent.keyboard("{Enter}");
  await visible("Changed since last apply. Other frames use the earlier settings.");
  await button("Leave batch").click();
  await visible("Keep frame 1 and close the other 2? You can undo this.");
  await button("Stay in batch").click();
  await button("Leave batch").click();
  await button("Keep frame 1").click();
  await expect.element(button("Export image")).toBeVisible();
  expect(session.state.document.mode).toBe("single");
});

test("frames of different sizes are listed before an animation is made", async () => {
  const { session } = await start();
  drop([await file("a.png"), await file("b.png", 30, 40), await file("c.png")]);
  await button("Start batch with all 3").click();
  await button("Export batch").click();
  await button("Apply and export").click();
  await radio("Animated GIF").click();
  await button("Create GIF").click();
  await visible(/All frames of an animation must have the same size/);
  await visible("2. b.png");
  await button("Show frame 2").click();
  expect(dialog().elements()).toEqual([]);
  await visible("b.png");
  const { document } = session.state;
  const second = document.mode === "batch" && document.frames[1]!.id;
  expect(session.state.selectedFrameId).toBe(second);
});

test("frames that fail are shown", async () => {
  const { crashes } = await openBatch(2);
  crashes.push("frame", "frame", "frame", "frame");
  await button("Apply to all 2 frames").click();
  await visible("2 frames could not be processed.");
  await expect.element(button("Export batch")).toBeDisabled();
  await button("Show first").click();
  await expect.element(page.getByRole("alert").first()).toBeVisible();
});

test("frames can be chosen, moved, and removed with the keyboard and mouse", async () => {
  const { session } = await openBatch(4);
  const names = () =>
    session.state.document.mode === "batch"
      ? session.state.document.frames.map((frame) => frame.source.name[0]).join("")
      : "";
  const strip = page.getByRole("listbox", { name: "Frames" });
  strip.element().focus();
  await userEvent.keyboard("{ArrowRight}{ArrowRight}");
  await visible(/^Frame 3 of 4$/);
  await button("Move frame left").click();
  expect(names()).toBe("1324");
  await page.getByRole("option", { name: /^Frame 4/ }).click({ modifiers: ["Shift"] });
  await visible("3 marked");
  await button("Move 3 frames left").click();
  expect(names()).toBe("3241");
  await page.getByRole("option", { name: /^Frame 2/ }).click({ modifiers: ["Control"] });
  await visible("2 marked");
  await button("Remove 2 frames").click();
  expect(names()).toBe("21");
  strip.element().focus();
  await userEvent.keyboard("{Home}{Delete}{Delete}");
  expect(names()).toBe("1");
  await button("Undo").click();
  await button("Undo").click();
  expect(names()).toBe("3241");

  const [first, last] = [/^Frame 1/, /^Frame 4/].map((name) => page.getByRole("option", { name }));
  const order = names();
  await userEvent.dragAndDrop(first!, last!, { targetPosition: { x: 100, y: 60 } });
  expect(names()).toBe(order.slice(1) + order[0]);
});

test("exports of one image", async () => {
  const { session } = await openImage("photo.of.cat.png");
  const saved = downloads();
  await userEvent.keyboard("{Control>}s{/Control}");
  await expect.element(field("File name")).toHaveValue("photo.of.cat-dithered");
  await button("Save image").click();
  await visible("Saved photo.of.cat-dithered.png");
  const blob = await (await fetch(saved[0]!.url)).blob();
  const bitmap = await createImageBitmap(blob);
  expect([bitmap.width, bitmap.height]).toEqual([60, 40]);
  await radio("GIF").click();
  await field("File name").fill("mine");
  await button("Save image").click();
  await visible("Saved mine.gif");

  // Copying always uses PNG.
  const write = vi.spyOn(navigator.clipboard, "write").mockImplementation(async ([item]) => {
    expect((await item!.getType("image/png")).type).toBe("image/png");
  });
  await button("Copy image").click();
  await visible("Copied as PNG");
  write.mockRejectedValue(new DOMException("no", "NotAllowedError"));
  await button("Copy image").click();
  await visible("The browser did not allow copying. Save the image instead.");
  await userEvent.keyboard("{Escape}");
  expect(dialog().elements()).toEqual([]);
  // The choices stay.
  await button("Export image").click();
  await expect.element(radio("GIF")).toBeChecked();
  expect(session.state.document.mode).toBe("single");
});

test("everything important works from the keyboard", async () => {
  const { session } = await openImage("cat.png", 900, 700);
  image().element().focus();
  await userEvent.keyboard("1");
  await visible("100%");
  await userEvent.keyboard("{+}{+}");
  await visible("300%");
  await userEvent.keyboard("-{ArrowLeft}{ArrowDown}o");
  await visible("200%");
  await expect.element(button("Original")).toHaveAttribute("aria-pressed", "true");
  await userEvent.keyboard("o0");
  await expect.element(button("Original")).toHaveAttribute("aria-pressed", "false");

  // A dialog keeps the focus and gives it back.
  button("About").element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(dialog()).toHaveAccessibleName("Grainwright");
  for (let i = 0; i < 8; i++) {
    await userEvent.tab();
    if (focused() !== document.body) expect(focused().closest("dialog")).not.toBeNull();
  }
  await userEvent.keyboard("{Escape}");
  await expect.element(button("About")).toHaveFocus();
  await userEvent.keyboard("{Control>}o{/Control}");
  await expect.element(dialog()).toHaveAccessibleName("Open an image");
  await userEvent.keyboard("{Escape}");

  // Every control can be reached, in order, and shows its focus.
  button("Open").element().focus();
  const seen = new Set<Element>();
  while (!seen.has(focused()) && seen.size < 100) {
    seen.add(focused());
    if (focused().matches("input:is([type=color], [type=radio], [type=range])")) {
      // These show it on another element, or were checked above.
    } else expect(getComputedStyle(focused()).outlineStyle, focused().outerHTML).toBe("solid");
    await userEvent.tab();
    if (focused() === document.body || !document.querySelector(".app")!.contains(focused())) break;
  }
  const controls = [...document.querySelectorAll<HTMLElement>(".app :is(button, input, select)")];
  const missed = controls.filter(
    (control) =>
      !seen.has(control) &&
      control.checkVisibility() &&
      !control.matches(":disabled, input[type=radio]:not(:checked)") &&
      control.closest(".app header") === null,
  );
  expect(missed.map((control) => control.outerHTML)).toEqual([]);

  await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  session.apply({ contrast: 5 });
  image().element().focus();
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(recipe(session).contrast).toBe(0);
  await userEvent.keyboard("{Control>}y{/Control}");
  expect(recipe(session).contrast).toBe(5);
});

test("the image can be zoomed at the pointer and moved", async () => {
  await openImage("cat.png", 900, 700);
  await button("100%").click();
  const canvas = image().element() as HTMLCanvasElement;
  const { left, top, width, height } = canvas.getBoundingClientRect();
  const wheel = (options: WheelEventInit) => {
    const event = new WheelEvent("wheel", {
      clientX: left + width / 4,
      clientY: top + height / 4,
      bubbles: true,
      cancelable: true,
      ...options,
    });
    canvas.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(wheel({ deltaY: -100, ctrlKey: true })).toBe(true);
  await visible("200%");
  const pixels = () =>
    canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
  await pause(50);
  const before = pixels();
  wheel({ deltaY: 60 });
  await expect.poll(() => same(pixels(), before)).toBe(false);
  // Zoom is left alone everywhere else.
  const outside = new WheelEvent("wheel", { deltaY: 1, ctrlKey: true, cancelable: true });
  button("Undo").element().dispatchEvent(outside);
  expect(outside.defaultPrevented).toBe(false);
});

test("pasted text stays in text fields, and closing asks first", async () => {
  const { session } = await start();
  const leave = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(leave()).toBe(false);
  paste("https://example.com/a.png", field("Paste image URL").element());
  await pause(50);
  expect(session.state.status).toBe("empty");
  paste([await file("cat.png")], field("Paste image URL").element());
  await expect.element(button("Export image")).toBeVisible();
  expect(leave()).toBe(true);
});

test("every screen passes the automatic checks", async () => {
  const { session } = await start();
  await inspect("start");
  drop([await file("cat.png")]);
  await expect.element(button("Export image")).toBeVisible();
  await inspect("image");
  for (const method of ["Ordered", "Bayer", "Random"]) {
    await radio(method).click();
    await inspect(method);
  }
  await radio("Ordered").click();
  await button(/^Matrix:/).click();
  await inspect("matrix list");
  await page.getByRole("option", { name: /^Custom matrix/ }).click();
  await inspect("custom matrix");
  await userEvent.keyboard("{Escape}");
  await page.getByRole("checkbox", { name: "Recolor" }).click();
  await button("Edit as text").click();
  await inspect("recolor");
  await radio("From image").click();
  await button("Open").click();
  await inspect("open dialog");
  await button("Close").click();
  await button("About").click();
  await inspect("about");
  await button("Close").click();
  await button("Export image").click();
  await inspect("export");
  await button("Close").click();
  drop([new File(["no"], "notes.txt")]);
  await visible(/not supported/);
  await inspect("problem");

  drop(await files(3));
  await inspect("several files");
  await button("Start batch with all 3").click();
  await inspect("batch");
  await button("Export batch").click();
  await inspect("apply first");
  await button("Apply and export").click();
  await radio("Animated GIF").click();
  await button("Create GIF").click();
  await expect.element(button("Save GIF")).toBeVisible();
  await inspect("finished animation");
  await button("Close").click();
  await visible("All 3 frames use these settings.");
  await inspect("applied");
  await button("Leave batch").click();
  await inspect("leave batch");
  await button("Stay in batch").click();
  expect(session.state.document.mode).toBe("batch");
});

test("the default settings fit without scrolling", async () => {
  await page.viewport(1440, 760);
  await openImage();
  const panel = button("1 Adjust").element().closest("section")!.parentElement!;
  expect(panel.scrollHeight).toBeLessThanOrEqual(panel.clientHeight);
});

test("narrow and low windows", async () => {
  await page.viewport(375, 760);
  const { session } = await start();
  await inspect("phone start");
  drop(await files(3));
  await button("Start batch with all 3").click();
  for (const name of ["Adjust", "Palette", "Output", "Dither"]) {
    const tab = page.getByRole("tab", { name });
    await tab.click();
    await expect.element(tab).toHaveAttribute("aria-selected", "true");
    await inspect(`phone, ${name}`);
  }
  await userEvent.keyboard("{Home}");
  await expect.element(page.getByRole("tab", { name: "Adjust" })).toHaveFocus();
  await button("More").click();
  await inspect("phone menu");
  await button("Move frame right").click();
  expect(session.state.document).toMatchObject({ frames: [{}, { source: { name: "1.png" } }, {}] });
  await button("Remove frame").click();
  await expect.element(button("Apply to all 2 frames")).toBeVisible();

  await page.viewport(768, 900);
  await inspect("tablet");
  await page.viewport(1100, 800);
  await inspect("small desktop");
  // A laptop at 200% zoom.
  await page.viewport(640, 400);
  await inspect("zoomed");
  await expect.element(button("Apply to all 2 frames")).toBeInTheDocument();
  await page.viewport(320, 400);
  await inspect("zoomed phone");
});

function crc32(bytes: Uint8Array) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}
