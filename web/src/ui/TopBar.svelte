<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "./app.svelte";
  import Icon from "./controls/Icon.svelte";
  import IconButton from "./controls/IconButton.svelte";
  import Theme from "./Theme.svelte";

  let { narrow, phone }: { narrow: boolean; phone: boolean } = $props();
  const app = getApp();
  const uid = $props.id();
  const key = /Mac/.test(navigator.platform) ? "Cmd" : "Ctrl";
  const size = $derived(app.state.sourceSize);
  let menu = $state<HTMLElement>();

  /** Runs a menu entry and closes the menu. */
  const chosen = (run: () => void) => () => {
    menu?.hidePopover();
    run();
  };
  const batch = () => (app.frames ? (app.dialog = "leave") : void app.startBatch());
  const batchLabel = $derived(app.frames ? "Leave batch" : "Start batch");

  function move(by: number) {
    app.session.moveFrames([app.state.selectedFrameId!], app.frameIndex + by);
  }
</script>

<header>
  {#if app.source}<h1>Grainwright</h1>{:else}<p class="mark">Grainwright</p>{/if}

  {#if app.source}
    <div class="group">
      {#if !phone}
        <button type="button" class="button" onclick={() => (app.dialog = "open")}>
          <Icon name="upload" />{app.frames ? "Add images" : "Open"}
        </button>
      {/if}
      {#if !narrow}
        <button type="button" class="button" onclick={batch}>
          <Icon name="layers" />{batchLabel}
        </button>
      {/if}
    </div>
  {/if}
  {#if app.source || app.state.canUndo || app.state.canRedo}
    <div class="group tight">
      <IconButton
        icon="cornerUpLeft"
        label="Undo"
        hint="{key}+Z"
        tip="below"
        disabled={!app.state.canUndo}
        onclick={() => app.undo()}
      />
      <IconButton
        icon="cornerUpRight"
        label="Redo"
        hint="{key}+Shift+Z"
        tip="below"
        disabled={!app.state.canRedo}
        onclick={() => app.redo()}
      />
    </div>
  {/if}

  <p class="file mono">
    {#if app.source && !phone}
      <span class="name" title={app.source.name}>{app.source.name}</span>
      {#if size}<span class="size">{size.width}x{size.height}</span>{/if}
    {/if}
  </p>

  {#if narrow}
    <button type="button" class="button" popovertarget="{uid}-menu">
      <Icon name="moreHorizontal" />More
    </button>
    <div id="{uid}-menu" class="menu" popover bind:this={menu}>
      {#if app.source}
        {#if phone}
          <button type="button" class="button" onclick={chosen(() => (app.dialog = "open"))}>
            <Icon name="upload" />{app.frames ? "Add images" : "Open"}
          </button>
        {/if}
        <button type="button" class="button" onclick={chosen(batch)}>
          <Icon name="layers" />{batchLabel}
        </button>
        {#if phone && app.frames}
          <button
            type="button"
            class="button"
            disabled={app.frameIndex === 0}
            onclick={() => move(-1)}
          >
            <Icon name="arrowLeft" />Move frame left
          </button>
          <button
            type="button"
            class="button"
            disabled={app.frameIndex === app.frames.length - 1}
            onclick={() => move(1)}
          >
            <Icon name="arrowRight" />Move frame right
          </button>
          <button
            type="button"
            class="button"
            disabled={app.frames.length === 1}
            onclick={chosen(() => app.session.removeFrames([app.state.selectedFrameId!]))}
          >
            <Icon name="trash2" />Remove frame
          </button>
        {/if}
      {/if}
      <Theme />
      <button type="button" class="button" onclick={chosen(() => (app.dialog = "about"))}>
        <Icon name="info" />About
      </button>
    </div>
  {:else}
    <Theme />
    <button type="button" class="button quiet" onclick={() => (app.dialog = "about")}>
      <Icon name="info" />About
    </button>
  {/if}
</header>

<style>
  header {
    display: flex;
    flex-shrink: 0;
    gap: 1rem;
    align-items: center;
    min-height: 3.5rem;
    padding: 0.25rem var(--pad);
    border-bottom: 1px solid var(--rule);
  }
  h1,
  .mark {
    font: 400 1.75rem / 2rem var(--serif);
  }
  .group {
    display: flex;
    gap: 0.5rem;
  }
  .tight {
    gap: 0.25rem;
  }
  .file {
    display: flex;
    flex: 1 1 0;
    gap: 1rem;
    min-width: 0;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .size {
    flex-shrink: 0;
    color: var(--muted);
  }
  .menu {
    position: fixed;
    inset: 3.5rem 0 auto auto;
    width: 16rem;
    max-width: 100vw;
    margin: 0;
    padding: 0.5rem;
    border: 1px solid var(--ink);
    background: var(--paper);
    color: var(--ink);
  }
  .menu:popover-open {
    display: grid;
    gap: 0.5rem;
  }
  .menu .button {
    justify-content: flex-start;
  }
  @media (max-width: 767px) {
    header {
      gap: 0.25rem;
      padding-inline: 0.75rem;
    }
  }
  @media (max-width: 359px) {
    h1,
    .mark {
      font-size: 1.375rem;
    }
  }
</style>
