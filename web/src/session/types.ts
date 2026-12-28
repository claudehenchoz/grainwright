// SPDX-License-Identifier: GPL-3.0-or-later

import type { AppError, ExportOptions, ImageRef, Recipe, RGB } from "../worker/protocol";

export type {
  AppError,
  ErrorCode,
  ExportOptions,
  Method,
  RampOptions,
  Recipe,
  RenderedFrame,
  RGB,
  RGBA,
} from "../worker/protocol";

/** Which image, and how to read it. `id` is the hash of the original file. */
export type SourceRef = ImageRef & {
  name: string;
  /** Original delay in hundredths of a second, for frames of an animated GIF. */
  delayCs: number | null;
};

export type Frame = { id: string; source: SourceRef };

/** One state in the history. Never changed after it is made. */
export type Document =
  | { mode: "single"; source: SourceRef | null; recipe: Recipe }
  | { mode: "batch"; frames: Frame[]; recipe: Recipe; applied: Recipe | null };

export type OpenResult = {
  /** Images added. For a new batch, the frames in it. */
  opened: number;
  /** Extra files, because only one image is opened. */
  notOpened: File[];
  /** Frames in the opened GIF, otherwise 1. Always 1 in a batch. */
  animationFrames: number;
  failed: { name: string; error: AppError }[];
};

export type BatchExportOptions =
  /** A ZIP. */
  | { output: "files"; image: ExportOptions }
  | {
      output: "animation";
      /** `source` keeps the timing of animated GIFs. */
      timing: { fps: number } | "source";
      /** 0 repeats forever. */
      plays: number;
    };

type Size = { width: number; height: number };

export type SessionState = {
  /** Includes any active preview. */
  document: Document;
  canUndo: boolean;
  canRedo: boolean;
  /** Null unless in a batch, like everything about frames below. */
  selectedFrameId: string | null;
  /** Whether other frames do not have the settings of the selected one yet. */
  needsApply: boolean;
  /** By frame id. */
  frameStatus: Record<string, "unapplied" | "queued" | "done" | "error">;
  /** Why frames failed, by frame id. */
  frameErrors: Record<string, AppError>;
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
  | { type: "rendered"; renderId: number; durationMs: number }
  /** A frame of the batch has been rendered with the applied settings. */
  | { type: "frameRendered"; frameId: string }
  | { type: "progress"; task: "import" | "apply" | "export"; done: number; total: number };
