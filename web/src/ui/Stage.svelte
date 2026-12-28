<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getApp } from "./app.svelte";
  import Icon from "./controls/Icon.svelte";
  import IconButton from "./controls/IconButton.svelte";
  import { methodName } from "./names";
  import { fitting, nextZoom } from "./picture";

  /** Shown between the image and the bar. */
  let { children }: { children?: Snippet } = $props();
  const app = getApp();
  let canvas: HTMLCanvasElement;
  /** In screen pixels. */
  let area = $state({ width: 0, height: 0 });
  /** Null follows the size of the area. */
  let chosen = $state<number | null>(null);
  /** The middle of the view, as a position in the image from 0 to 1. */
  let center = $state({ x: 0.5, y: 0.5 });
  let slow = $state(false);
  let themes = $state(0);

  const size = $derived(app.state.outputSize);
  const fit = $derived(size && area.width ? fitting(size, area.width, area.height) : 1);
  const zoom = $derived(chosen ?? fit);
  const percent = $derived(Math.round(zoom * 100));
  const name = $derived.by(() => {
    if (!app.source || !size) return "Image";
    const frame = app.frames ? `Frame ${app.frameIndex + 1}, ` : "";
    const shown = app.original ? "original" : methodName(app.recipe.method);
    return `${frame}${app.source.name}, ${size.width} by ${size.height} pixels, ${shown}`;
  });

  // A new image starts at its best size.
  $effect.pre(() => {
    void app.source?.id;
    chosen = null;
    center = { x: 0.5, y: 0.5 };
  });

  $effect(() => {
    if (app.state.status !== "rendering") {
      slow = false;
      return;
    }
    const timer = setTimeout(() => (slow = true), 300);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const exact = entry!.devicePixelContentBoxSize?.[0];
      const box = exact ?? {
        inlineSize: Math.round(entry!.contentRect.width * devicePixelRatio),
        blockSize: Math.round(entry!.contentRect.height * devicePixelRatio),
      };
      area = { width: box.inlineSize, height: box.blockSize };
    });
    try {
      observer.observe(canvas, { box: "device-pixel-content-box" });
    } catch {
      observer.observe(canvas);
    }
    return () => observer.disconnect();
  });

  /** Keeps the image in view: centered if it fits, otherwise without gaps. */
  function offset(center: number, length: number, room: number) {
    if (length <= room) return Math.round((room - length) / 2);
    return Math.round(Math.max(room - length, Math.min(0, room / 2 - center * length)));
  }

  function placement() {
    const { width, height } = size!;
    return {
      x: offset(center.x, width * zoom, area.width),
      y: offset(center.y, height * zoom, area.height),
      zoom,
    };
  }

  let frame = 0;
  $effect(() => {
    void [app.drawing, themes, app.original, zoom, center, area, size];
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  });
  $effect(() => () => cancelAnimationFrame(frame));

  function draw() {
    if (canvas.width !== area.width) canvas.width = area.width;
    if (canvas.height !== area.height) canvas.height = area.height;
    const context = canvas.getContext("2d")!;
    context.clearRect(0, 0, canvas.width, canvas.height);
    const picture = app.original ?? app.picture;
    if (!picture || !size) return;
    // While a new size is being worked out, the old image is shown at its place.
    const at = placement();
    const scale = (size.width * zoom) / picture.width;
    checkerboard(context, at.x, at.y, size.width * zoom, size.height * zoom);
    picture.draw(context, { ...at, zoom: scale });
  }

  let pattern: { key: string; fill: CanvasPattern } | null = null;

  function checkerboard(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
  ) {
    const side = Math.max(1, Math.round(8 * devicePixelRatio));
    const { color, backgroundColor } = getComputedStyle(canvas);
    const key = `${side} ${color} ${backgroundColor}`;
    if (pattern?.key !== key) {
      const tile = document.createElement("canvas");
      tile.width = tile.height = side * 2;
      const squares = tile.getContext("2d")!;
      squares.fillStyle = color;
      squares.fillRect(0, 0, side * 2, side * 2);
      squares.fillStyle = backgroundColor;
      squares.fillRect(0, 0, side, side);
      squares.fillRect(side, side, side, side);
      pattern = { key, fill: context.createPattern(tile, "repeat")! };
    }
    context.fillStyle = pattern.fill;
    context.fillRect(x, y, Math.round(width), Math.round(height));
  }

  /** Changes the zoom but keeps the point under the pointer where it is. */
  function zoomTo(next: number | null | undefined, at = { x: area.width / 2, y: area.height / 2 }) {
    if (next === undefined || !size) return;
    if (next === null) {
      chosen = null;
      return;
    }
    const { x, y } = placement();
    const point = { x: (at.x - x) / (size.width * zoom), y: (at.y - y) / (size.height * zoom) };
    chosen = next;
    center = clamp({
      x: point.x + (area.width / 2 - at.x) / (size.width * next),
      y: point.y + (area.height / 2 - at.y) / (size.height * next),
    });
  }

  function clamp({ x, y }: { x: number; y: number }) {
    const limit = (value: number, length: number, room: number) => {
      const edge = Math.min(0.5, room / 2 / length);
      return Math.max(edge, Math.min(1 - edge, value));
    };
    return {
      x: limit(x, size!.width * zoom, area.width),
      y: limit(y, size!.height * zoom, area.height),
    };
  }

  function pan(x: number, y: number) {
    if (!size) return;
    const scale = devicePixelRatio / zoom;
    center = clamp({
      x: center.x - (x * scale) / size.width,
      y: center.y - (y * scale) / size.height,
    });
  }

  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { distance: number; zoom: number } | null = null;
  let dragging = $state(false);

  function position({ offsetX, offsetY }: { offsetX: number; offsetY: number }) {
    return { x: offsetX * devicePixelRatio, y: offsetY * devicePixelRatio };
  }

  function between() {
    const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  }

  function onpointerdown(event: PointerEvent) {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, position(event));
    dragging = true;
    if (pointers.size === 2) pinch = { distance: between().distance, zoom };
  }

  function onpointermove(event: PointerEvent) {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    const now = position(event);
    pointers.set(event.pointerId, now);
    if (pointers.size === 1) {
      pan((now.x - last.x) / devicePixelRatio, (now.y - last.y) / devicePixelRatio);
    } else if (pointers.size === 2 && pinch) {
      const { distance, middle } = between();
      const wanted = (pinch.zoom * distance) / pinch.distance;
      // Only the levels at which the pattern stays exact.
      const next = nextZoom(zoom, wanted > zoom ? 1 : -1);
      const far = next && Math.abs(Math.log(wanted / zoom)) > Math.abs(Math.log(next / zoom)) * 0.7;
      if (far) zoomTo(next, middle);
    }
  }

  function onpointerend(event: PointerEvent) {
    pointers.delete(event.pointerId);
    pinch = null;
    dragging = pointers.size > 0;
  }

  let wheel = 0;
  function onwheel(event: WheelEvent) {
    event.preventDefault();
    const line = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    if (!event.ctrlKey && !event.metaKey) {
      const across = event.shiftKey && event.deltaX === 0;
      pan(-(across ? event.deltaY : event.deltaX) * line, across ? 0 : -event.deltaY * line);
      return;
    }
    if (Math.sign(event.deltaY) !== Math.sign(wheel)) wheel = 0;
    wheel += event.deltaY * line;
    // Trackpads send many small steps, and a mouse wheel few large ones.
    if (Math.abs(wheel) < 30) return;
    zoomTo(nextZoom(zoom, wheel < 0 ? 1 : -1), position(event));
    wheel = 0;
  }

  // Added by hand, because Svelte makes wheel handlers passive.
  $effect(() => {
    canvas.addEventListener("wheel", onwheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onwheel);
  });

  function onkeydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const actions: Record<string, () => void> = {
      "+": () => zoomTo(nextZoom(zoom, 1)),
      "=": () => zoomTo(nextZoom(zoom, 1)),
      "-": () => zoomTo(nextZoom(zoom, -1)),
      "0": () => zoomTo(null),
      "1": () => zoomTo(1),
      o: () => void app.toggleOriginal(),
      ArrowLeft: () => pan(48, 0),
      ArrowRight: () => pan(-48, 0),
      ArrowUp: () => pan(0, 48),
      ArrowDown: () => pan(0, -48),
    };
    const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!action) return;
    event.preventDefault();
    action();
  }
</script>

<svelte:window onthemechange={() => themes++} />

<div class={["area", { dragging }]}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_no_interactive_element_to_noninteractive_role -->
  <canvas
    bind:this={canvas}
    tabindex="0"
    role="img"
    aria-label={name}
    aria-describedby="stage-keys"
    {onkeydown}
    {onpointerdown}
    {onpointermove}
    onpointerup={onpointerend}
    onpointercancel={onpointerend}
  ></canvas>
  <p id="stage-keys" class="visually-hidden">
    Press plus or minus to zoom, 0 to fit, 1 for 100 percent, arrow keys to move, and O for the
    original.
  </p>
</div>

{@render children?.()}

<div class="bar" role="group" aria-label="View">
  <button
    type="button"
    class="button"
    aria-pressed={app.original !== null}
    disabled={!app.picture && app.drawing === 0}
    onclick={() => app.toggleOriginal()}
  >
    <Icon name="eye" />Original
  </button>
  <div class="zoom">
    <IconButton
      icon="minus"
      label="Zoom out"
      disabled={!nextZoom(zoom, -1)}
      onclick={() => zoomTo(nextZoom(zoom, -1))}
    />
    <span class="mono percent">{percent}%</span>
    <IconButton
      icon="plus"
      label="Zoom in"
      disabled={!nextZoom(zoom, 1)}
      onclick={() => zoomTo(nextZoom(zoom, 1))}
    />
  </div>
  <button type="button" class="button" onclick={() => zoomTo(null)}>Fit</button>
  {#if percent >= 100}
    <button type="button" class="button" onclick={() => zoomTo(1)}>100%</button>
  {/if}
  <div class="hint">
    <p class="note" role="status">
      {#if slow}Rendering{:else if zoom < 1}Shown at {percent}%.{/if}
    </p>
    {#if zoom < 1}
      <button type="button" class="link" onclick={() => zoomTo(1)}>
        View at 100% to see the exact pattern
      </button>
    {/if}
  </div>
</div>

<style>
  .area {
    position: relative;
    flex: 1 1 0;
    min-height: 0;
    background: var(--surround);
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    /* Also the colors of the checkerboard. */
    background: var(--surround);
    color: var(--paper);
    cursor: grab;
    forced-color-adjust: none;
    touch-action: none;
  }
  canvas:focus-visible {
    outline-offset: -4px;
  }
  .dragging canvas {
    cursor: grabbing;
  }
  .bar {
    display: flex;
    flex-shrink: 0;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
    min-height: 3.5rem;
    padding: 0.25rem var(--pad);
    border-top: 1px solid var(--rule);
  }
  .zoom {
    display: flex;
    align-items: center;
  }
  .percent {
    min-width: 5ch;
    text-align: center;
  }
  .hint {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .link {
    min-height: var(--height);
    padding: 0;
    border: 0;
    background: none;
    font-size: 0.75rem;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .link:hover {
    text-decoration-thickness: 2px;
  }
  @media (max-width: 1099px) {
    .bar {
      row-gap: 0;
      padding-bottom: 0;
    }
    /* Always has its line, so that the image does not move while rendering. */
    .hint {
      flex-basis: 100%;
      min-height: var(--height);
    }
  }
  @media (max-width: 767px) {
    .bar {
      column-gap: 0.25rem;
      padding-inline: 0.75rem;
    }
  }
</style>
