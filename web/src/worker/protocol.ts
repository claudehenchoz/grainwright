// SPDX-License-Identifier: GPL-3.0-or-later

// Messages between the session and the engine worker.

export type RGB = [number, number, number];
export type RGBA = [number, number, number, number];

export type Method =
  | {
      kind: "random";
      seed: number;
      varyPerFrame: boolean;
      range:
        | { mode: "uniform"; min: number; max: number }
        | { mode: "rgb"; r: [number, number]; g: [number, number]; b: [number, number] };
    }
  | { kind: "bayer"; x: number; y: number }
  | { kind: "ordered"; matrix: string | { matrix: number[][]; max: number } }
  | { kind: "diffusion"; matrix: string | number[][]; serpentine: boolean };

export type Recipe = {
  version: 1;
  resize: { width: number | null; height: number | null };
  grayscale: boolean;
  saturation: number;
  contrast: number;
  brightness: number;
  palette:
    | { kind: "fixed"; colors: RGB[] }
    | { kind: "auto"; count: 2 | 4 | 8 | 16 | 32 | 64 | 128 | 256 };
  recolor: RGBA[] | null;
  method: Method;
  strength: number;
  upscale: number;
};

export type ErrorCode =
  | "unsupported_format"
  | "decode_failed"
  | "image_too_large"
  | "fetch_blocked"
  | "fetch_http_error"
  | "no_image_in_paste"
  | "invalid_recipe"
  | "invalid_matrix"
  | "invalid_color"
  | "frame_size_mismatch"
  | "cancelled"
  | "gif_palette_full"
  | "engine_crashed";

export type AppError = { code: ErrorCode; field?: string; message: string };

export type ExportOptions =
  | { format: "png"; compression: "default" | "none" | "fast" | "best" }
  | { format: "gif" };

/** A black-to-white ramp, linear in sRGB values. */
export type RampOptions = {
  width: number;
  height: number;
  palette: RGB[];
  recolor: RGBA[] | null;
  method: Method;
  strength: number;
};

/** The first message, with the compiled engine. */
export type Start = { type: "start"; module: WebAssembly.Module };

/** Every request has its own id, higher than all before it. */
export type Request =
  /** Replaces the image, unless the file cannot be read. */
  | { type: "open"; id: number; file: Blob; applyExif: boolean }
  /** Replaces any earlier render. `frame` is the position in a batch. */
  | { type: "render"; id: number; recipe: Recipe; frame: number }
  | { type: "export"; id: number; recipe: Recipe; frame: number; options: ExportOptions }
  /** The open image after resizing. Answered between slices of other work. */
  | { type: "source"; id: number; recipe: Recipe }
  /** Dithers a ramp. Answered between slices of other work. */
  | { type: "ramp"; id: number; options: RampOptions }
  /** Stops a render or an export. */
  | { type: "cancel"; id: number };

/** `id` is that of the request. */
export type Response =
  | { type: "opened"; id: number; width: number; height: number; animationFrames: number }
  /** RGBA pixels of the next rows, starting at `y`. */
  | {
      type: "rows";
      id: number;
      width: number;
      height: number;
      y: number;
      pixels: Uint8Array<ArrayBuffer>;
    }
  | { type: "rendered"; id: number; palette: RGB[]; grayscale: boolean; durationMs: number }
  | { type: "exported"; id: number; file: Blob }
  /** The answer to `source` and `ramp`. */
  | { type: "pixels"; id: number; width: number; pixels: Uint8Array<ArrayBuffer> }
  | { type: "error"; id: number; error: AppError }
  /** The engine is unusable and the worker must be replaced. */
  | { type: "crashed"; message: string };
