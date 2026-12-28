<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { untrack } from "svelte";
  import type { AppError, BatchExportOptions, ExportOptions } from "../../session/types";
  import { asAppError, getApp } from "../app.svelte";
  import Dialog from "../controls/Dialog.svelte";
  import Icon from "../controls/Icon.svelte";
  import NumberField from "../controls/NumberField.svelte";
  import Problem from "../controls/Problem.svelte";
  import Switch from "../controls/Switch.svelte";

  const app = getApp();
  const uid = $props.id();
  const { choices } = app;
  const batch = app.frames !== null;
  const animated = $derived(batch && choices.output === "animation");
  const extension = $derived(animated ? "gif" : batch ? "zip" : choices.format);
  const canCopy = !batch && typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;
  const hasTiming = $derived(!!app.frames?.every((frame) => frame.source.delayCs !== null));
  const timing = $derived(hasTiming ? choices.timing : "fps");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  let base = $state(
    batch
      ? "grainwright-batch"
      : `${(app.source?.name ?? "image").replace(/\.[^.\s]{1,5}$/, "")}-dithered`,
  );
  let working = $state(false);
  let status = $state("");
  let error = $state.raw<AppError | null>(null);
  let result = $state.raw<{ url: string; blob: Blob } | null>(null);
  let playing = $state(!still);

  const delay = $derived.by(() => {
    try {
      return app.session.core.frameDelay(choices.fps);
    } catch {
      return null;
    }
  });
  const different = $derived(
    error?.code === "frame_size_mismatch"
      ? error.frames!.map((id) => ({
          id,
          index: app.frames!.findIndex((frame) => frame.id === id),
        }))
      : [],
  );

  // A finished animation no longer matches once a choice changes.
  $effect.pre(() => {
    void JSON.stringify(choices);
    untrack(drop);
    error = null;
  });
  $effect(() => () => {
    app.session.cancelExport();
    app.exporting = null;
    drop();
  });

  function drop() {
    if (result) URL.revokeObjectURL(result.url);
    result = null;
  }

  function options(format = choices.format): ExportOptions {
    return format === "png" ? { format, compression: choices.compression } : { format };
  }

  function batchOptions(): BatchExportOptions {
    if (!animated) return { output: "files", image: options() };
    const plays = { forever: 0, once: 1, times: choices.times }[choices.repeat];
    return {
      output: "animation",
      timing: timing === "source" ? "source" : { fps: choices.fps },
      plays,
    };
  }

  /** Runs one export, and shows its problem or progress in the dialog. */
  async function run(work: () => Promise<void>) {
    working = true;
    status = "";
    error = null;
    app.exporting = null;
    try {
      await work();
    } catch (problem) {
      const next = asAppError(problem);
      if (next.code !== "cancelled") error = next;
    } finally {
      working = false;
      app.exporting = null;
    }
  }

  const save = () =>
    run(async () => {
      drop();
      const blob = batch
        ? await app.session.exportBatch(batchOptions())
        : await app.session.export(options());
      app.announce("Export finished");
      if (animated) {
        playing = !still;
        result = { url: URL.createObjectURL(blob), blob };
        return;
      }
      download(blob);
      status = `Saved ${fileName()}`;
    });

  const copy = () =>
    run(async () => {
      const png = app.session.export(options("png"));
      try {
        // Safari only allows this if the image is still a promise.
        await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      } catch {
        await png; // Reports the reason if it was the export that failed.
        throw {
          code: "cancelled",
          message: (status = "The browser did not allow copying. Save the image instead."),
        } satisfies AppError;
      }
      status = "Copied as PNG";
      app.announce(status);
    });

  const fileName = () => `${base.trim() || "image"}.${extension}`;

  function download(blob: Blob) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName();
    link.click();
    // The browser needs the address for a moment after the click.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function stop() {
    playing = false;
  }

  /** Shows only the first frame. A GIF cannot be paused in place. */
  async function showFirst(canvas: HTMLCanvasElement) {
    const bitmap = await createImageBitmap(result!.blob);
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
  }
</script>

<Dialog title={batch ? "Export batch" : "Export image"} onclose={() => (app.dialog = null)}>
  <div class="stack" inert={working}>
    {#if batch}
      <Switch
        label="What to export"
        options={[
          { id: "files", name: "Separate files" },
          { id: "animation", name: "Animated GIF" },
        ]}
        value={choices.output}
        onchoose={(output) => (choices.output = output)}
      />
    {/if}

    {#if animated}
      <div class="row">
        <label for="{uid}-timing">Timing</label>
        <select
          id="{uid}-timing"
          class="field"
          bind:value={() => timing, (next) => (choices.timing = next)}
        >
          <option value="fps">Frame rate</option>
          <option value="source" disabled={!hasTiming}>
            {hasTiming ? "Original timing" : "Original timing (not every frame has one)"}
          </option>
        </select>
      </div>
      {#if timing === "fps"}
        <div class="row">
          <label for="{uid}-fps">Frames per second</label>
          <NumberField
            id="{uid}-fps"
            value={choices.fps}
            min={0.01}
            max={100}
            oncommit={(fps) => void (choices.fps = fps!)}
          />
        </div>
        {#if delay}
          <p class="note">
            Plays at {Number((100 / delay).toFixed(delay > 100 ? 2 : 1))} frames per second.
            {#if delay < 2}Some viewers play this more slowly.{/if}
          </p>
        {/if}
      {/if}
      <div class="row">
        <label for="{uid}-repeat">Repeat</label>
        <select id="{uid}-repeat" class="field" bind:value={choices.repeat}>
          <option value="forever">Forever</option>
          <option value="once">Once</option>
          <option value="times">A number of times</option>
        </select>
      </div>
      {#if choices.repeat === "times"}
        <div class="row">
          <label for="{uid}-times">Times to play</label>
          <NumberField
            id="{uid}-times"
            value={choices.times}
            integer
            min={1}
            max={65535}
            oncommit={(times) => void (choices.times = times!)}
          />
        </div>
      {/if}
    {:else}
      <Switch
        label="Format"
        options={[
          { id: "png", name: "PNG" },
          { id: "gif", name: "GIF" },
        ]}
        value={choices.format}
        onchoose={(format) => (choices.format = format)}
      />
      {#if choices.format === "png"}
        <div class="row">
          <label for="{uid}-compression">Compression</label>
          <select id="{uid}-compression" class="field" bind:value={choices.compression}>
            <option value="default">Default</option>
            <option value="best">Smallest file</option>
            <option value="fast">Fastest</option>
            <option value="none">None</option>
          </select>
        </div>
      {/if}
    {/if}

    {#if !batch && app.exportSize}
      <div class="row">
        <span>Size</span>
        <span class="mono">
          {app.exportSize.width.toLocaleString("en-US")} x
          {app.exportSize.height.toLocaleString("en-US")}
        </span>
      </div>
    {/if}
    <div class="row">
      <label for="{uid}-name">File name</label>
      <span class="name">
        <input
          id="{uid}-name"
          class="field mono"
          type="text"
          autocomplete="off"
          spellcheck="false"
          bind:value={base}
        />
        <span class="mono">.{extension}</span>
      </span>
    </div>
  </div>

  {#if result}
    <div class="preview">
      {#if playing}
        <img src={result.url} alt="The finished animation" />
      {:else}
        {#key result}
          <!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role -->
          <canvas
            role="img"
            aria-label="The first frame of the finished animation"
            {@attach (canvas) => void showFirst(canvas)}
          ></canvas>
        {/key}
      {/if}
    </div>
  {/if}

  <Problem text={error?.message} />
  {#if different.length > 0}
    <ul class="stack">
      {#each different.slice(0, 5) as { id, index } (id)}
        <li class="different">
          <span class="mono">{index + 1}. {app.frames![index]!.source.name}</span>
          <button
            type="button"
            class="button"
            aria-label="Show frame {index + 1}"
            onclick={() => {
              app.dialog = null;
              app.session.selectFrame(id);
            }}
          >
            Show frame
          </button>
        </li>
      {/each}
    </ul>
    {#if different.length > 5}<p>And {different.length - 5} more.</p>{/if}
    <p>Set both width and height under Adjust, then apply, to make all frames the same size.</p>
  {/if}

  {#if working}
    <div class="stack" role="status">
      <p id="{uid}-progress">
        {#if app.exporting}
          Exporting: <span class="mono">{app.exporting.done} of {app.exporting.total}</span>
        {:else}
          Exporting
        {/if}
      </p>
      <progress
        aria-labelledby="{uid}-progress"
        max={app.exporting?.total ?? 1}
        value={app.exporting?.done}
      ></progress>
    </div>
    <div class="inline">
      <button type="button" class="button" onclick={() => app.session.cancelExport()}>
        Cancel
      </button>
    </div>
  {:else if result}
    <div class="inline">
      <button type="button" class="button primary" onclick={() => download(result!.blob)}>
        <Icon name="download" />Save GIF
      </button>
      {#if playing}
        <button type="button" class="button" onclick={stop}>Stop</button>
      {:else}
        <button type="button" class="button" onclick={() => (playing = true)}>Play</button>
      {/if}
    </div>
  {:else}
    <div class="inline">
      <button type="button" class="button primary" onclick={save}>
        {#if animated}
          Create GIF
        {:else}
          <Icon name="download" />{batch ? "Save ZIP" : "Save image"}
        {/if}
      </button>
      {#if canCopy}
        <button type="button" class="button" onclick={copy}><Icon name="copy" />Copy image</button>
      {/if}
      <p role="status">{status}</p>
    </div>
  {/if}
</Dialog>

<style>
  .name {
    display: flex;
    gap: 0.25rem;
    align-items: center;
  }
  .different {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    justify-content: space-between;
  }
  .different .mono {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .preview {
    display: flex;
    justify-content: center;
    max-height: 40dvh;
    background: var(--surround);
  }
  .preview > * {
    max-width: 100%;
    max-height: 40dvh;
    object-fit: contain;
    image-rendering: pixelated;
  }
</style>
