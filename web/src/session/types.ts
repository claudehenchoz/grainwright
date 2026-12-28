// SPDX-License-Identifier: GPL-3.0-or-later

import type { AppError, Recipe, RGB } from "../worker/protocol";

export type {
  AppError,
  ErrorCode,
  ExportOptions,
  Method,
  RampOptions,
  Recipe,
  RGB,
  RGBA,
} from "../worker/protocol";

/** Which image, and how to read it. */
export type SourceRef = {
  /** Hash of the original file. */
  id: string;
  name: string;
  /** 0 unless taken from an animated GIF. */
  animationFrame: number;
  /** Original delay in hundredths of a second, for animated GIF frames. */
  delayCs: number | null;
  applyExif: boolean;
};

export type Frame = { id: string; source: SourceRef };

/** One state in the history. Never changed after it is made. */
export type Document =
  | { mode: "single"; source: SourceRef | null; recipe: Recipe }
  | { mode: "batch"; frames: Frame[]; recipe: Recipe; applied: Recipe | null };

export type OpenResult = {
  /** Images added. */
  opened: number;
  /** Extra files, because only one image is opened. */
  notOpened: File[];
  /** Frames in the opened GIF, otherwise 1. */
  animationFrames: number;
  failed: { name: string; error: AppError }[];
};

type Size = { width: number; height: number };

export type SessionState = {
  /** Includes any active preview. */
  document: Document;
  canUndo: boolean;
  canRedo: boolean;
  selectedFrameId: string | null;
  needsApply: boolean;
  frameStatus: Record<string, "unapplied" | "queued" | "done" | "error">;
  sourceSize: Size | null;
  /** Before upscaling. */
  outputSize: Size | null;
  /** The colors of the last finished render. */
  resolvedPalette: RGB[] | null;
  /** Also true if a gray palette forces it. */
  grayscaleActive: boolean;
  status: "empty" | "loading" | "rendering" | "ready" | "error";
  error: AppError | null;
};

export type SessionEvent =
  | { type: "state"; state: SessionState }
  /** Finished rows of the image in `state`, starting at `y`. */
  | { type: "rows"; renderId: number; y: number; rows: ImageData }
  | { type: "rendered"; renderId: number; durationMs: number };
