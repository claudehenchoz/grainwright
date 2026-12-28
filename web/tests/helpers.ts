// SPDX-License-Identifier: GPL-3.0-or-later

export const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A test image with ramps and some detail. */
export async function photo(width: number, height: number, seed = 1): Promise<Blob> {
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

/** For opening a file directly in a worker. */
export const IMAGE = { id: "test", animationFrame: 0, applyExif: true };
