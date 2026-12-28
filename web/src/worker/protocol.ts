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
  | "batch_not_applied"
  | "frame_size_mismatch"
  | "missing_frame_delay"
  | "export_too_large"
  | "cancelled"
  | "gif_palette_full"
  | "engine_crashed";

export type AppError = {
  code: ErrorCode;
  field?: string;
  message: string;
  /** The ids of the frames that a batch export failed on. */
  frames?: string[];
};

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

/** Which image in a file, and how to read it. */
export type ImageRef = {
  /** The same for files with the same content. */
  id: string;
  /** 0 unless taken from an animated GIF. */
  animationFrame: number;
  applyExif: boolean;
};

/** A finished image, small enough to keep many of them. */
export type RenderedFrame = {
  /** Before upscaling. */
  width: number;
  /** A position in `colors` for each pixel. */
  indices: Uint8Array<ArrayBuffer>;
  /** The alpha of each source pixel. Empty if all are opaque. */
  alpha: Uint8Array<ArrayBuffer>;
  /** 4 bytes each. */
  colors: Uint8Array<ArrayBuffer>;
};

/** The first message, with the compiled engine. */
export type Start = { type: "start"; module: WebAssembly.Module };

/** Every request has its own id, higher than all before it. */
export type Request =
  /** Replaces the image, unless the file cannot be read. */
  | { type: "open"; id: number; file: Blob; image: ImageRef }
  /** Replaces any earlier render. `frame` is the position in a batch. */
  | { type: "render"; id: number; recipe: Recipe; frame: number }
  | { type: "export"; id: number; recipe: Recipe; frame: number; options: ExportOptions }
  /** The open image after resizing. Answered between slices of other work. */
  | { type: "source"; id: number; recipe: Recipe }
  /** Dithers a ramp. Answered between slices of other work. */
  | { type: "ramp"; id: number; options: RampOptions }
  /** Stops a render, an export, or a job. */
  | { type: "cancel"; id: number }
  | Job;

/**
 * Work that does not depend on the open image. Only pool workers get these, one
 * at a time, and answer with `idle` when they are ready for the next.
 */
export type Job =
  /** Checks that a file can be read, and finds its size and frames. */
  | { type: "probe"; id: number; file: Blob; image: ImageRef }
  | { type: "frame"; id: number; file: Blob; image: ImageRef; recipe: Recipe; frame: number }
  /** The image before any change except its size, which is never enlarged to fit `max`. */
  | { type: "still"; id: number; file: Blob; image: ImageRef; size: { recipe: Recipe } | { max: number } }
  | { type: "compose"; id: number; rendered: RenderedFrame }
  | { type: "encode"; id: number; rendered: RenderedFrame; upscale: number; options: ExportOptions }
  /** Adds a frame to an animated GIF, or starts one. */
  | {
      type: "animate";
      id: number;
      rendered: RenderedFrame;
      delayCs: number;
      start?: { plays: number; upscale: number };
    }
  /** Completes the animated GIF. */
  | { type: "finish"; id: number };

/** `id` is that of the request. */
export type Response =
  /** `delays` has one entry for each frame of a GIF, and is empty for others. */
  | { type: "opened"; id: number; width: number; height: number; delays: number[] }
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
  /** `crc` is the checksum for ZIP files. */
  | { type: "exported"; id: number; file: Blob; crc: number }
  | { type: "frame"; id: number; rendered: RenderedFrame }
  | { type: "added"; id: number }
  /** The answer to `source`, `ramp`, `still`, and `compose`. */
  | { type: "pixels"; id: number; width: number; pixels: Uint8Array<ArrayBuffer> }
  | { type: "error"; id: number; error: AppError }
  /** A pool worker has finished or given up its job. `memory` is in bytes. */
  | { type: "idle"; memory: number }
  /** The engine is unusable and the worker must be replaced. */
  | { type: "crashed"; message: string };
