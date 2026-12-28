// SPDX-License-Identifier: GPL-3.0-or-later

import type { Method, Recipe, RGB, RGBA } from "../session/types";

const MATRICES: Record<string, string> = {
  ClusteredDot4x4: "Clustered dot 4x4",
  ClusteredDotDiagonal8x8: "Diagonal dot 8x8",
  Vertical5x3: "Vertical 5x3",
  Horizontal3x5: "Horizontal 3x5",
  ClusteredDotDiagonal6x6: "Diagonal dot 6x6",
  ClusteredDotDiagonal8x8_2: "Diagonal dot 8x8, second",
  ClusteredDotDiagonal16x16: "Diagonal dot 16x16",
  ClusteredDot6x6: "Clustered dot 6x6",
  ClusteredDotSpiral5x5: "Spiral dot 5x5",
  ClusteredDotHorizontalLine: "Horizontal lines",
  ClusteredDotVerticalLine: "Vertical lines",
  ClusteredDot8x8: "Clustered dot 8x8",
  ClusteredDot6x6_2: "Clustered dot 6x6, second",
  ClusteredDot6x6_3: "Clustered dot 6x6, third",
  ClusteredDotDiagonal8x8_3: "Diagonal dot 8x8, third",
  Simple2D: "Simple 2D",
  FloydSteinberg: "Floyd-Steinberg",
  FalseFloydSteinberg: "False Floyd-Steinberg",
  JarvisJudiceNinke: "Jarvis, Judice, Ninke",
  TwoRowSierra: "Two-row Sierra",
  SierraLite: "Sierra Lite",
  StevenPigeon: "Steven Pigeon",
};

export const matrixName = (id: string) => MATRICES[id] ?? id;

export function methodName(method: Method): string {
  switch (method.kind) {
    case "random":
      return "random noise";
    case "bayer":
      return `Bayer ${method.x}x${method.y}`;
    default:
      return typeof method.matrix === "string" ? matrixName(method.matrix) : "custom matrix";
  }
}

export type Preset = { id: string; name: string; colors: RGB[]; recolor: RGBA[] | null };

const parse = (text: string) =>
  text.split(" ").map((hex) => [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)) as RGB);

function preset(name: string, colors: string, recolor?: string): Preset {
  const shown = recolor ? parse(recolor).map(([r, g, b]): RGBA => [r, g, b, 255]) : null;
  return { id: name, name, colors: parse(colors), recolor: shown };
}

export const PRESETS: Preset[] = [
  preset("Black and white", "000000 FFFFFF"),
  preset("Four grays", "000000 555555 AAAAAA FFFFFF"),
  preset("Eight primaries", "000000 FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF FFFFFF"),
  preset("Pocket green", "000000 555555 AAAAAA FFFFFF", "0F380F 306230 8BAC0F 9BBC0F"),
  preset("Blueprint", "1E1E1E CDCDCD EDEDED FFFFFF", "11161E 116BCD 63B3ED E1EFFF"),
];

export const hex = ([r, g, b]: readonly number[]) =>
  [r, g, b].map((v) => v!.toString(16).padStart(2, "0")).join("").toUpperCase();

export const css = (color: readonly number[]) =>
  `rgb(${color[0]} ${color[1]} ${color[2]} / ${(color[3] ?? 255) / 255})`;

export const isGray = (palette: Recipe["palette"]) =>
  palette.kind === "fixed" && palette.colors.every(([r, g, b]) => r === g && g === b);

export const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
