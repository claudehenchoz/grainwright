// SPDX-License-Identifier: GPL-3.0-or-later

import init, { Method, Renderer } from "../src/wasm/grainwright_wasm.js";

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
  const failed = [];
  for (const [name, checksum] of Object.entries(expected)) {
    const kind = name.slice(0, name.indexOf(" "));
    const spec = name.slice(kind.length + 1);
    const pixels = render(renderers[kind], palettes[kind], spec, 0.8, kind === "gray", 7);
    let hash = 0x811c9dc5;
    for (const byte of pixels) hash = Math.imul(hash ^ byte, 0x01000193);
    if (hash >>> 0 !== checksum) failed.push(name);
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

self.onmessage = async ({ data }) => {
  try {
    await init();
    const failed = verify(data.checksums);
    const results = [...measure([1920, 1080], 9), ...measure([4000, 3000], 3)];
    self.postMessage({ failed, results });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
