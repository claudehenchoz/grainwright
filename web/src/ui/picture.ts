// SPDX-License-Identifier: GPL-3.0-or-later

/** Some browsers limit the size of a canvas, so large images need several. */
const TILE = 2048;

type Tile = { x: number; y: number; context: OffscreenCanvasRenderingContext2D };

/** Where the image is on a canvas, in screen pixels. */
export type Placement = { x: number; y: number; zoom: number };

export class Picture {
  readonly width: number;
  readonly height: number;
  #tiles: Tile[] = [];

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    for (let y = 0; y < height; y += TILE) {
      for (let x = 0; x < width; x += TILE) {
        const canvas = new OffscreenCanvas(Math.min(TILE, width - x), Math.min(TILE, height - y));
        this.#tiles.push({ x, y, context: canvas.getContext("2d")! });
      }
    }
  }

  /** Replaces whole rows. */
  put(rows: ImageData, top: number) {
    for (const { x, y, context } of this.#tiles) {
      if (y < top + rows.height && y + TILE > top) context.putImageData(rows, -x, top - y);
    }
  }

  /** Fills this with a scaled copy, to have something to show until rows arrive. */
  copy(from: Picture) {
    const zoom = this.width / from.width;
    for (const { x, y, context } of this.#tiles) {
      context.imageSmoothingEnabled = zoom < 1;
      for (const tile of from.#tiles) {
        const { width, height } = tile.context.canvas;
        const [left, top] = [tile.x * zoom - x, (tile.y * this.height) / from.height - y];
        const down = this.height / from.height;
        context.drawImage(tile.context.canvas, left, top, width * zoom, height * down);
      }
    }
  }

  draw(target: CanvasRenderingContext2D, { x, y, zoom }: Placement) {
    target.imageSmoothingEnabled = zoom < 1;
    target.imageSmoothingQuality = "high";
    for (const { x: tileX, y: tileY, context } of this.#tiles) {
      const { canvas } = context;
      // Whole pixels, so that tiles meet without a visible line.
      const left = Math.round(x + tileX * zoom);
      const top = Math.round(y + tileY * zoom);
      const right = Math.round(x + (tileX + canvas.width) * zoom);
      const bottom = Math.round(y + (tileY + canvas.height) * zoom);
      if (right <= 0 || bottom <= 0 || left >= target.canvas.width || top >= target.canvas.height) {
        continue;
      }
      if (zoom < 1) {
        target.drawImage(canvas, left, top, right - left, bottom - top);
        continue;
      }
      // Only the visible part, because the whole tile can be extremely large.
      const fromX = Math.max(0, Math.floor(-left / zoom));
      const fromY = Math.max(0, Math.floor(-top / zoom));
      const wide = Math.min(canvas.width - fromX, Math.ceil(target.canvas.width / zoom) + 1);
      const high = Math.min(canvas.height - fromY, Math.ceil(target.canvas.height / zoom) + 1);
      target.drawImage(
        canvas,
        fromX,
        fromY,
        wide,
        high,
        left + fromX * zoom,
        top + fromY * zoom,
        wide * zoom,
        high * zoom,
      );
    }
  }
}

export const ZOOMS = [0.25, 0.5, 1, 2, 3, 4, 6, 8, 16];

/** The largest whole multiple that fits, or else whatever fits. */
export function fitting(image: { width: number; height: number }, width: number, height: number) {
  const scale = Math.min(width / image.width, height / image.height);
  if (scale < 1) return scale;
  return ZOOMS.findLast((zoom) => zoom <= scale)!;
}

export function nextZoom(zoom: number, direction: 1 | -1): number | undefined {
  // A little tolerance, because fitted zooms are not exact.
  return direction > 0
    ? ZOOMS.find((other) => other > zoom * 1.001)
    : ZOOMS.findLast((other) => other < zoom * 0.999);
}
