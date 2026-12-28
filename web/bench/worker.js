// SPDX-License-Identifier: GPL-3.0-or-later

import init, { Method, Picture, Renderer } from "../src/wasm/grainwright_wasm.js";

const BLACK_WHITE = [0, 0, 0, 255, 255, 255];
const SIXTEEN_COLORS = Array.from({ length: 48 }, (_, i) => (i * 89 + 31) % 256);

function method(spec) {
  const [kind, value] = spec.split(" ");
  if (kind === "random") return Method.random(7, -0.5, 0.5);
  if (kind === "bayer") return Method.bayer(...value.split("x").map(Number));
  if (kind === "ordered") return Method.ordered(value);
  return Method.diffusion(value, true);
}

function render(renderer, palette, spec, strength, gray, rowsPerStep) {
  const m = method(spec);
  renderer.begin(new Uint8Array(palette), m, strength, gray);
  m.free();
  while (!renderer.step(rowsPerStep));
  return renderer.pixels();
}

function checksum(...parts) {
  let hash = 0x811c9dc5;
  for (const bytes of parts) {
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
  }
  return hash >>> 0;
}

// Runs the whole pipeline, writes both file types, and opens the PNG again.
function verifyRecipe(source, json, expected) {
  const { upscale } = JSON.parse(json);
  const output = source.render(json, 0);
  const pixels = output.pixels();
  const png = output.png(upscale, "default");
  if (checksum(pixels, png, output.gif(upscale)) !== expected) return false;
  return checksum(Picture.open(output.png(1, "best"), true).pixels()) === checksum(pixels);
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
  const renderers = {
    gray: new Renderer(image(true), width, height),
    color: new Renderer(image(false), width, height),
  };
  const palettes = {
    gray: [0, 0, 0, 90, 90, 90, 255, 255, 255],
    color: [0, 0, 0, 200, 30, 40, 20, 180, 60, 240, 240, 200],
  };
  const picture = Picture.fromPixels(image(false), width, height);
  const failed = [];
  for (const [name, wanted] of Object.entries(expected)) {
    const kind = name.slice(0, name.indexOf(" "));
    const spec = name.slice(kind.length + 1);
    if (kind === "recipe") {
      if (!verifyRecipe(picture, spec, wanted)) failed.push(name);
      continue;
    }
    const pixels = render(renderers[kind], palettes[kind], spec, 0.8, kind === "gray", 7);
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
    const renderer = new Renderer(photo(width, height, gray), width, height);
    for (const spec of ["bayer 8x8", "diffusion FloydSteinberg"]) {
      const once = () => {
        const start = performance.now();
        // About 8 ms of work per step, as in the real worker.
        render(renderer, palette, spec, 1, gray, 64);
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
    renderer.free();
  }
  return results;
}

const DEFAULTS = {
  version: 1,
  resize: { width: null, height: null },
  grayscale: false,
  saturation: 0,
  contrast: 0,
  brightness: 0,
  palette: { kind: "fixed", colors: [[0, 0, 0], [200, 30, 40], [20, 180, 60], [240, 240, 200]] },
  recolor: null,
  method: { kind: "bayer", x: 8, y: 8 },
  strength: 1,
  upscale: 1,
};

// The other stages, for one image of 1920x1080. Rows that render include
// adjusting and dithering, so compare them with the first.
async function measureStages() {
  const pixels = photo(1920, 1080, false);
  const picture = Picture.fromPixels(pixels, 1920, 1080);
  const canvas = new OffscreenCanvas(1920, 1080);
  const image = new ImageData(new Uint8ClampedArray(pixels.buffer), 1920, 1080);
  canvas.getContext("2d").putImageData(image, 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  const time = (work, runs = 5) => {
    const times = [];
    for (let i = 0; i <= runs; i++) {
      const start = performance.now();
      work()?.free?.();
      times.push(performance.now() - start);
    }
    // The first run includes compiling.
    return Math.round(times.slice(1).sort((a, b) => a - b)[runs >> 1]);
  };
  const render = (changes) => () => picture.render(JSON.stringify({ ...DEFAULTS, ...changes }), 0);
  const output = render({})();
  const png = output.png(1, "default");
  return {
    "render, 4 colors": time(render({})),
    "with saturation": time(render({ saturation: 30 })),
    "with contrast": time(render({ contrast: 30 })),
    "with automatic palette of 16": time(render({ palette: { kind: "auto", count: 16 } })),
    "with resize to half": time(render({ resize: { width: 960, height: null } })),
    "write PNG": time(() => void output.png(1, "default")),
    "write PNG, best": time(() => void output.png(1, "best")),
    "write GIF": time(() => void output.gif(1)),
    "open PNG": time(() => Picture.open(png, true)),
    "open JPEG": time(() => Picture.open(jpeg, true)),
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
