<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import type { Frame } from "../session/types";
  import { getApp, thumbnailKey } from "./app.svelte";
  import Icon from "./controls/Icon.svelte";
  import IconButton from "./controls/IconButton.svelte";
  import { count } from "./names";

  let { phone }: { phone: boolean } = $props();
  const app = getApp();
  const uid = $props.id();
  const frames = $derived(app.frames ?? []);
  const cell = $derived(phone ? 72 : 112);
  const STATUS = {
    unapplied: null,
    queued: { icon: "clock", text: "waiting" },
    done: { icon: "check", text: "done" },
    error: { icon: "alertTriangle", text: "failed" },
  } as const;

  let scroller: HTMLDivElement;
  let left = $state(0);
  let width = $state(0);
  // One more on each side, so that quick scrolling shows fewer gaps.
  const first = $derived(Math.max(0, Math.floor(left / cell) - 1));
  const visible = $derived(frames.slice(first, Math.ceil((left + width) / cell) + 1));

  /** The marked frames, or else the selected one. */
  const chosen = $derived(app.marked.size > 0 ? [...app.marked] : [app.state.selectedFrameId!]);
  const positions = $derived(
    chosen.map((id) => frames.findIndex((frame) => frame.id === id)).sort((a, b) => a - b),
  );
  const what = $derived(chosen.length > 1 ? count(chosen.length, "frame") : "frame");
  let drag = $state<{ from: number; x: number; to: number | null } | null>(null);

  $effect(() => {
    const at = app.frameIndex * cell;
    if (at < scroller.scrollLeft) scroller.scrollLeft = at;
    else if (at + cell > scroller.scrollLeft + scroller.clientWidth) {
      scroller.scrollLeft = at + cell - scroller.clientWidth;
    }
  });

  $effect(() => {
    const controller = new AbortController();
    for (const frame of visible) void app.loadThumbnail(frame, 192, controller.signal);
    return () => controller.abort();
  });

  function show(canvas: HTMLCanvasElement, image: ImageData) {
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d")!.putImageData(image, 0, 0);
  }

  function select(index: number) {
    const frame = frames[index];
    if (!frame) return;
    app.marked.clear();
    app.session.selectFrame(frame.id);
  }

  function onclick(event: MouseEvent, index: number) {
    if (event.shiftKey) {
      app.marked.clear();
      const [from, to] = [Math.min(app.frameIndex, index), Math.max(app.frameIndex, index)];
      for (const frame of frames.slice(from, to + 1)) app.marked.add(frame.id);
    } else if (event.ctrlKey || event.metaKey) {
      if (app.marked.size === 0) app.marked.add(app.state.selectedFrameId!);
      const { id } = frames[index]!;
      if (!app.marked.delete(id)) app.marked.add(id);
    } else select(index);
  }

  function remove() {
    if (chosen.length >= frames.length) return;
    app.session.removeFrames(chosen);
    app.marked.clear();
    app.announce(`Removed ${count(chosen.length, "frame")}`);
  }

  function move(by: -1 | 1) {
    app.session.moveFrames(chosen, positions[0]! + by);
    app.announce(`Moved to position ${positions[0]! + 1}`);
  }

  function onkeydown(event: KeyboardEvent) {
    const next = {
      ArrowLeft: app.frameIndex - 1,
      ArrowRight: app.frameIndex + 1,
      Home: 0,
      End: frames.length - 1,
    }[event.key];
    if (next !== undefined) select(next);
    else if (event.key === "Delete") remove();
    else return;
    event.preventDefault();
  }

  // Dragging is for a mouse or pen. A finger scrolls the strip instead.
  function onpointerdown(event: PointerEvent, index: number) {
    if (event.pointerType === "touch" || event.button !== 0) return;
    drag = { from: index, x: event.clientX, to: null };
  }

  function onpointermove(event: PointerEvent) {
    if (!drag || (drag.to === null && Math.abs(event.clientX - drag.x) < 6)) return;
    if (drag.to === null) scroller.setPointerCapture(event.pointerId);
    const x = event.clientX - scroller.getBoundingClientRect().left + scroller.scrollLeft;
    drag.to = Math.max(0, Math.min(frames.length, Math.round(x / cell)));
  }

  function onpointerup() {
    if (drag && drag.to !== null) {
      const { id } = frames[drag.from]!;
      const ids = app.marked.has(id) ? [...app.marked] : [id];
      const moved = new Set(ids);
      // The position counts only the frames that stay.
      const before = frames.slice(0, drag.to).filter((frame) => !moved.has(frame.id));
      app.session.moveFrames(ids, before.length);
    }
    drag = null;
  }

  const describe = (frame: Frame, index: number) => {
    const status = STATUS[app.state.frameStatus[frame.id] ?? "unapplied"];
    return `Frame ${index + 1}, ${frame.source.name}${status ? `, ${status.text}` : ""}`;
  };
</script>

<section class={["strip", { phone }]} aria-label="Batch">
  {#if !phone}
    <div class="tools">
      <p>
        {#if app.marked.size > 1}
          {app.marked.size} marked
        {:else}
          Frame <span class="mono">{app.frameIndex + 1}</span> of
          <span class="mono">{frames.length}</span>
        {/if}
      </p>
      <div class="buttons">
        <IconButton
          icon="arrowLeft"
          label="Move {what} left"
          align="start"
          disabled={positions[0] === 0}
          onclick={() => move(-1)}
        />
        <IconButton
          icon="arrowRight"
          label="Move {what} right"
          disabled={positions.at(-1) === frames.length - 1}
          onclick={() => move(1)}
        />
        <IconButton
          icon="trash2"
          label="Remove {what}"
          hint={chosen.length >= frames.length ? "one frame must stay" : undefined}
          disabled={chosen.length >= frames.length}
          onclick={remove}
        />
      </div>
    </div>
  {/if}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="scroller"
    bind:this={scroller}
    bind:clientWidth={width}
    onscroll={() => (left = scroller.scrollLeft)}
    {onpointermove}
    {onpointerup}
    onpointercancel={() => (drag = null)}
  >
    <div
      class="list"
      role="listbox"
      tabindex="0"
      aria-label="Frames"
      aria-orientation="horizontal"
      aria-multiselectable="true"
      aria-activedescendant="{uid}-{app.state.selectedFrameId}"
      style:width="{frames.length * cell}px"
      {onkeydown}
    >
      {#each visible as frame, offset (frame.id)}
        {const index = $derived(first + offset)}
        {const status = $derived(STATUS[app.state.frameStatus[frame.id] ?? "unapplied"])}
        {const image = $derived(app.thumbnails.get(thumbnailKey(frame)))}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div
          id="{uid}-{frame.id}"
          class={[
            "cell",
            { selected: index === app.frameIndex, marked: app.marked.has(frame.id) },
          ]}
          role="option"
          tabindex="-1"
          aria-selected={index === app.frameIndex || app.marked.has(frame.id)}
          aria-label={describe(frame, index)}
          aria-setsize={frames.length}
          aria-posinset={index + 1}
          title={describe(frame, index)}
          style:left="{index * cell}px"
          style:width="{cell}px"
          onclick={(event) => onclick(event, index)}
          onpointerdown={(event) => onpointerdown(event, index)}
        >
          <span class="head">
            <span class="mono">{index + 1}</span>
            {#if status}<Icon name={status.icon} />{/if}
          </span>
          <span class="picture">
            {#if image}<canvas {@attach (canvas) => show(canvas, image)}></canvas>{/if}
          </span>
          {#if !phone}<span class="name mono">{frame.source.name}</span>{/if}
        </div>
      {/each}
      {#if drag && drag.to !== null}
        <span class="drop" style:left="{drag.to * cell}px"></span>
      {/if}
    </div>
    <button type="button" class="add" onclick={() => (app.dialog = "open")}>
      <Icon name="plus" size={20} />Add images
    </button>
  </div>
</section>

<style>
  .strip {
    display: flex;
    flex-shrink: 0;
    height: 8rem;
    border-top: 1px solid var(--rule);
  }
  .tools {
    display: grid;
    flex-shrink: 0;
    align-content: space-between;
    padding: 0.75rem 0.5rem 0.5rem var(--pad);
    border-right: 1px solid var(--rule);
  }
  .buttons {
    display: flex;
    gap: 0.25rem;
    margin-left: -0.375rem;
  }
  .scroller {
    display: flex;
    flex: 1 1 0;
    min-width: 0;
    overflow: auto hidden;
    background: var(--surround);
  }
  .list {
    position: relative;
    flex-shrink: 0;
    height: 100%;
  }
  .list:focus-visible {
    outline-offset: -2px;
  }
  .cell {
    position: absolute;
    top: 0;
    bottom: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.5rem;
    cursor: pointer;
    touch-action: pan-x;
    user-select: none;
  }
  .cell:hover {
    background: var(--paper);
  }
  .marked {
    outline: 2px solid var(--ink);
    outline-offset: -4px;
  }
  .selected,
  .selected:hover {
    background: var(--ink);
    color: var(--paper);
  }
  .selected.marked {
    outline-color: var(--paper);
  }
  .head {
    display: flex;
    justify-content: space-between;
    height: 1rem;
    font-size: 0.75rem;
    line-height: 1rem;
  }
  .picture {
    display: flex;
    flex: 1 1 0;
    align-items: center;
    justify-content: center;
    min-height: 0;
  }
  canvas {
    max-width: 100%;
    max-height: 100%;
  }
  .name {
    overflow: hidden;
    font-size: 0.75rem;
    line-height: 1rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .drop {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 4px;
    margin-left: -2px;
    background: var(--ink);
  }
  .add {
    display: flex;
    flex: 0 0 7rem;
    flex-direction: column;
    gap: 0.25rem;
    align-items: center;
    justify-content: center;
    border: 0;
    background: none;
    font-weight: 500;
  }
  .add:hover {
    background: var(--paper);
  }
  .add:active {
    background: var(--ink);
    color: var(--paper);
  }
  .add:focus-visible {
    outline-offset: -4px;
  }
  .phone {
    height: 4.5rem;
  }
  .phone .cell {
    padding: 0.25rem;
    gap: 0;
  }
  @media (forced-colors: active) {
    .selected {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }
  }
</style>
