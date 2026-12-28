// SPDX-License-Identifier: GPL-3.0-or-later

import init, { Engine } from "../src/wasm/grainwright_wasm.js";

const BLACK_WHITE = [[0, 0, 0], [255, 255, 255]];
const SIXTEEN_COLORS = Array.from({ length: 16 }, (_, i) =>
  [0, 1, 2].map((c) => ((i * 3 + c) * 89 + 31) % 256),
);

const DEFAULTS = {
  version: 1,
  resize: { width: null, height: null },
  grayscale: false,
  saturation: 0,
  contrast: 0,
  brightness: 0,
  palette: { kind: "fixed", colors: BLACK_WHITE },
  recolor: null,
  method: { kind: "bayer", x: 8, y: 8 },
  strength: 1,
  upscale: 1,
};

const NOISE = { mode: "uniform", min: -0.5, max: 0.5 };

function method(spec) {
  const [kind, value] = spec.split(" ");
  if (kind === "random") return { kind, seed: 7, varyPerFrame: false, range: NOISE };
  if (kind === "bayer") {
    const [x, y] = value.split("x").map(Number);
    return { kind, x, y };
  }
  if (kind === "ordered") return { kind, matrix: value };
  return { kind, matrix: value, serpentine: true };
}

/** Renders in steps of `pixels` and returns the finished image. */
function render(engine, recipe, pixels = 8192) {
  engine.begin(typeof recipe === "string" ? recipe : JSON.stringify({ ...DEFAULTS, ...recipe }), 0);
  while (!engine.step(pixels));
  return engine.takeRows();
}

function checksum(...parts) {
  let hash = 0x811c9dc5;
  for (const bytes of parts) {
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
  }
  return hash >>> 0;
}

// Runs the whole pipeline, writes both file types, and opens a PNG again.
function verifyRecipe(engine, json, expected) {
  const { upscale } = JSON.parse(json);
  const pixels = render(engine, json);
  if (checksum(pixels, engine.png(upscale, "default"), engine.gif(upscale)) !== expected) {
    return false;
  }
  const opened = Engine.open(engine.png(1, "best"), true);
  return opened.width === engine.outputWidth && opened.height === engine.outputHeight;
}

// The same image and checksum as examples/checksums.rs in grainwright-core.
function verify(expected) {
  const width = 317;
  const height = 211;
  const image = (gray) => {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const x = i % width;
      const y = Math.floor(i / width);
      const v = [x * 7 + y, y * 11, x * y];
      data.set(gray ? [v[0] + v[1], v[0] + v[1], v[0] + v[1], 255] : [...v, 255], i * 4);
    }
    return data;
  };
  const engines = {
    gray: Engine.fromPixels(image(true), width, height),
    color: Engine.fromPixels(image(false), width, height),
  };
  const palettes = {
    gray: [[0, 0, 0], [90, 90, 90], [255, 255, 255]],
    color: [[0, 0, 0], [200, 30, 40], [20, 180, 60], [240, 240, 200]],
  };
  const failed = [];
  for (const [name, wanted] of Object.entries(expected)) {
    const kind = name.slice(0, name.indexOf(" "));
    const spec = name.slice(kind.length + 1);
    if (kind === "recipe") {
      if (!verifyRecipe(engines.color, spec, wanted)) failed.push(name);
      continue;
    }
    const palette = { kind: "fixed", colors: palettes[kind] };
    const recipe = { palette, method: method(spec), strength: Math.fround(0.8) };
    const pixels = render(engines[kind], recipe, 7 * width);
    if (checksum(pixels) !== wanted) failed.push(name);
  }
  return failed;
}

// Smooth ramps with some detail, close to what a photo does to the engine.
function photo(width, height, gray) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const wave = 128 + 90 * Math.sin(x / 97) * Math.cos(y / 61) + ((x * 31 + y * 17) % 23);
      data[i] = wave;
      data[i + 1] = gray ? wave : 255 - wave * 0.7;
      data[i + 2] = gray ? wave : (x / width) * 255;
      data[i + 3] = 255;
    }
  }
  return data;
}

function measure(size, runs) {
  const [width, height] = size;
  const results = [];
  for (const [kind, gray, palette] of [
    ["black and white", true, BLACK_WHITE],
    ["16 colors", false, SIXTEEN_COLORS],
  ]) {
    const engine = Engine.fromPixels(photo(width, height, gray), width, height);
    for (const spec of ["bayer 8x8", "diffusion FloydSteinberg"]) {
      let count = 0;
      const once = () => {
        // A tiny change, so that dithering cannot be skipped.
        const strength = 1 - (count++ % 2) / 1e6;
        const recipe = {
          palette: { kind: "fixed", colors: palette },
          method: method(spec),
          strength,
        };
        const start = performance.now();
        render(engine, recipe);
        return performance.now() - start;
      };
      once(); // Lets the browser finish compiling.
      const times = Array.from({ length: runs }, once).sort((a, b) => a - b);
      results.push({
        image: `${width}x${height}`,
        palette: kind,
        method: spec,
        median: Math.round(times[runs >> 1]),
        fastest: Math.round(times[0]),
      });
    }
    engine.free();
  }
  return results;
}

// The other stages, for one image of 1920x1080. Each starts from an engine that
// has kept the stages before it. Rows that render include dithering.
async function measureStages() {
  const pixels = photo(1920, 1080, false);
  const engine = Engine.fromPixels(pixels, 1920, 1080);
  const canvas = new OffscreenCanvas(1920, 1080);
  const image = new ImageData(new Uint8ClampedArray(pixels.buffer), 1920, 1080);
  canvas.getContext("2d").putImageData(image, 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  const time = (work, runs = 5) => {
    const times = [];
    for (let i = 0; i <= runs; i++) {
      const start = performance.now();
      work(i)?.free?.();
      times.push(performance.now() - start);
    }
    // The first run includes compiling.
    return Math.round(times.slice(1).sort((a, b) => a - b)[runs >> 1]);
  };
  const colors = { kind: "fixed", colors: SIXTEEN_COLORS.slice(0, 4) };
  const recolor = [1, 2, 3, 4].map((v) => [v * 50, v, v, 255]);
  const rendering = (change) =>
    time((i) => void render(engine, { palette: colors, ...change(i % 2) }));
  const results = {
    "render, 4 colors": rendering((i) => ({ strength: 1 - i / 1e6 })),
    "change saturation": rendering((i) => ({ saturation: 30 + i })),
    "change contrast": rendering((i) => ({ contrast: 30 + i })),
    "change saturation, automatic palette of 16": rendering((i) => ({
      saturation: 30 + i,
      palette: { kind: "auto", count: 16 },
    })),
    "change size to half": rendering((i) => ({ resize: { width: 960 + i, height: null } })),
    "change recolor": rendering((i) => ({ recolor: i ? recolor : null })),
  };
  render(engine, { palette: colors });
  const png = engine.png(1, "default");
  return {
    ...results,
    "write PNG": time(() => void engine.png(1, "default")),
    "write PNG, best": time(() => void engine.png(1, "best")),
    "write GIF": time(() => void engine.gif(1)),
    "open PNG": time(() => Engine.open(png, true)),
    "open JPEG": time(() => Engine.open(jpeg, true)),
  };
}

self.onmessage = async ({ data }) => {
  try {
    await init();
    const failed = verify(data.checksums);
    const results = [...measure([1920, 1080], 9), ...measure([4000, 3000], 3)];
    self.postMessage({ failed, results, stages: await measureStages() });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
