// SPDX-License-Identifier: GPL-3.0-or-later

import init, * as wasm from "../wasm/grainwright_wasm.js";
import url from "../wasm/grainwright_wasm_bg.wasm?url";
import type { AppError, Recipe, RGBA } from "../worker/protocol";

export type BuiltInMatrices = {
  /** Every cell is divided by `max`. */
  ordered: { id: string; matrix: number[][]; max: number }[];
  /** Every weight is divided by `divisor`. */
  diffusion: { id: string; matrix: number[][]; divisor: number }[];
};

/**
 * The parts of the engine that answer at once, on the main thread. Rust is the
 * only place that knows which settings are valid.
 */
export type Core = {
  /** The compiled engine, to share with workers. */
  module: WebAssembly.Module;
  defaultRecipe: Recipe;
  matrices: BuiltInMatrices;
  /** Throws an `AppError` if a recipe cannot be used for an image of this size. */
  checkRecipe(
    recipe: Recipe,
    size: { width: number; height: number },
  ): { width: number; height: number; grayscale: boolean };
  /** Reads colors separated by spaces. Throws an `AppError`. */
  parsePalette(text: string, allowAlpha: boolean): RGBA[];
  /** Reads a matrix in didder's format. Throws an `AppError`. */
  parseMatrix(kind: "ordered", json: string): { matrix: number[][]; max: number };
  parseMatrix(kind: "diffusion", json: string): number[][];
  /**
   * How long an animation really shows each frame, in hundredths of a second.
   * GIF cannot represent every rate. Throws an `AppError`.
   */
  frameDelay(fps: number): number;
};

let loading: Promise<Core> | null = null;

/** Downloads and prepares the engine. Later calls return the same one. */
export function loadCore(): Promise<Core> {
  loading ??= load().catch((error: unknown) => {
    loading = null; // So that it can be tried again.
    throw error;
  });
  return loading;
}

async function load(): Promise<Core> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The engine could not be loaded: error ${response.status}`);
  // Works with any static host. Compiling while streaming needs a certain
  // content type.
  const module = await WebAssembly.compile(await response.arrayBuffer());
  await init({ module_or_path: module });
  return {
    module,
    defaultRecipe: JSON.parse(wasm.defaultRecipe()) as Recipe,
    matrices: JSON.parse(wasm.builtInMatrices()) as BuiltInMatrices,
    checkRecipe(recipe, size) {
      const checked = wasm.checkRecipe(JSON.stringify(recipe), size.width, size.height);
      const { width, height, grayscale } = checked;
      checked.free();
      return { width, height, grayscale };
    },
    parsePalette(text, allowAlpha) {
      const bytes = wasm.parsePalette(text, allowAlpha);
      return Array.from(
        { length: bytes.length / 4 },
        (_, i) => [...bytes.subarray(i * 4, i * 4 + 4)] as RGBA,
      );
    },
    parseMatrix(kind: "ordered" | "diffusion", json: string) {
      wasm.checkMatrix(kind, json);
      return JSON.parse(json);
    },
    frameDelay: wasm.frameDelay,
  };
}

export function isAppError(error: unknown): error is AppError {
  return typeof error === "object" && error !== null && !(error instanceof Error) && "code" in error;
}
