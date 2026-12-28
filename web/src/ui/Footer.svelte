<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "./app.svelte";
  import Icon from "./controls/Icon.svelte";
  import { count } from "./names";

  const app = getApp();
  const total = $derived(app.frames?.length ?? 0);
  const all = $derived(total === 1 ? "this frame" : `all ${total} frames`);
  const statuses = $derived(Object.values(app.state.frameStatus));
  const failed = $derived(statuses.filter((status) => status === "error").length);
  const queued = $derived(statuses.filter((status) => status === "queued").length);
  const never = $derived(app.state.document.mode === "batch" && !app.state.document.applied);

  function showFirst() {
    const id = app.frames!.find((frame) => app.state.frameStatus[frame.id] === "error")!.id;
    app.session.selectFrame(id);
    app.notify({ kind: "error", text: app.state.frameErrors[id]!.message });
  }
</script>

<footer>
  {#if app.frames}
    <div class="status">
      {#if never}
        <p>Settings shown on frame {app.frameIndex + 1} only.</p>
      {:else if app.state.needsApply}
        <p>Changed since last apply. Other frames use the earlier settings.</p>
      {:else if queued > 0}
        <p id="applying">Applying: <span class="mono">{total - queued} of {total}</span></p>
        <progress aria-labelledby="applying" max={total} value={total - queued}></progress>
      {:else if failed > 0}
        <p>{count(failed, "frame")} could not be processed.</p>
        <button type="button" class="button" onclick={showFirst}>Show first</button>
      {:else}
        <p>{total === 1 ? "This frame uses" : `All ${total} frames use`} these settings.</p>
      {/if}
    </div>
    <div class="buttons">
      {#if app.state.needsApply}
        <button type="button" class="button primary" onclick={() => app.session.applyToBatch()}>
          Apply to {all}
        </button>
      {/if}
      <button
        type="button"
        class={["button", !app.state.needsApply && queued === 0 && failed === 0 && "primary"]}
        disabled={app.exportTooLarge || (!app.state.needsApply && failed > 0)}
        onclick={() => app.openExport()}
      >
        <Icon name="download" />Export batch
      </button>
    </div>
  {:else}
    <div class="buttons">
      <button
        type="button"
        class="button primary"
        disabled={app.exportTooLarge}
        onclick={() => app.openExport()}
      >
        <Icon name="download" />Export image
      </button>
    </div>
  {/if}
</footer>

<style>
  footer {
    display: grid;
    flex-shrink: 0;
    gap: 0.5rem;
    padding: 0.5rem var(--pad) calc(0.5rem + env(safe-area-inset-bottom));
    border-top: 1px solid var(--rule);
    /* The same gutter as the panel above, so that both have the same width. */
    overflow: hidden auto;
    scrollbar-gutter: stable;
  }
  .status {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
    align-items: center;
    justify-content: space-between;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .buttons .button {
    min-height: max(2rem, var(--height));
    flex: 1 1 auto;
  }
  progress {
    width: 100%;
  }
  @media (max-height: 520px), (max-width: 767px) {
    footer {
      scrollbar-gutter: auto;
    }
  }
</style>
