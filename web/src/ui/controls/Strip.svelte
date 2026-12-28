<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts" module>
  /** Strips in the matrix lists never change, so each is made only once. */
  const kept = new Map<string, Promise<ImageData | null>>();
</script>

<script lang="ts">
  import type { Method, RGB, RGBA } from "../../session/types";
  import { getApp } from "../app.svelte";

  type Props = {
    method: Method;
    strength?: number;
    palette?: RGB[] | null;
    recolor?: RGBA[] | null;
    height?: number;
    /** Keeps the result under this name. */
    keep?: string;
  };
  const BLACK_AND_WHITE: RGB[] = [[0, 0, 0], [255, 255, 255]];
  let {
    method,
    strength = 1,
    palette = BLACK_AND_WHITE,
    recolor = null,
    height = 32,
    keep,
  }: Props = $props();

  const app = getApp();
  let canvas: HTMLCanvasElement;
  let width = $state(0);
  let ratio = $state(devicePixelRatio);

  // Whole screen pixels for each dot, so that the pattern stays even.
  const dot = $derived(Math.max(1, Math.round(ratio)));
  const columns = $derived(Math.floor((width * ratio) / dot));
  const rows = $derived(Math.max(1, Math.round((height * ratio) / dot)));

  let running = false;
  let waiting: Parameters<typeof app.ramp>[0] | null = null;

  $effect(() => {
    if (columns < 1 || !palette) return;
    const matching = recolor?.length === palette.length ? recolor : null;
    const options = { width: columns, height: rows, palette, recolor: matching, method, strength };
    if (keep) {
      const key = `${keep} ${columns} ${rows}`;
      if (!kept.has(key)) kept.set(key, app.ramp(options));
      void kept.get(key)!.then((image) => (image ? draw(image) : kept.delete(key)));
      return;
    }
    waiting = options;
    void work();
  });

  /** One at a time. If settings change faster than that, only the last counts. */
  async function work() {
    if (running) return;
    running = true;
    while (waiting) {
      const options = waiting;
      waiting = null;
      const image = await app.ramp(options);
      if (image) draw(image);
    }
    running = false;
  }

  function draw(image: ImageData) {
    if (!canvas) return;
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d")!.putImageData(image, 0, 0);
  }
</script>

<svelte:window onresize={() => (ratio = devicePixelRatio)} />

<div bind:clientWidth={width} style:height="{height}px" aria-hidden="true">
  <canvas
    bind:this={canvas}
    style:width="{(columns * dot) / ratio}px"
    style:height="{(rows * dot) / ratio}px"
  ></canvas>
</div>

<style>
  div {
    overflow: hidden;
    background: var(--surround);
  }
  canvas {
    display: block;
    image-rendering: pixelated;
  }
</style>
