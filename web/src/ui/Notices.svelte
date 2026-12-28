<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "./app.svelte";
  import Icon from "./controls/Icon.svelte";
  import IconButton from "./controls/IconButton.svelte";

  const app = getApp();
  /** Problems with the current settings go away when they are solved. */
  const problem = $derived(app.state.status === "error" ? app.state.error : null);
</script>

<div class="notices">
  {#if app.slow && app.opening}
    <p class="notice" role="status">Opening {app.opening}</p>
  {/if}
  {#if problem}
    <div class="notice error" role="alert">
      <Icon name="alertTriangle" size={20} />
      <p class="text">
        {problem.code === "engine_crashed"
          ? "These settings stopped the image engine twice. Undo the last change to continue."
          : problem.message}
      </p>
      <button
        type="button"
        class="button"
        disabled={!app.state.canUndo}
        onclick={() => app.undo()}
      >
        Undo
      </button>
    </div>
  {/if}
  {#each app.notices as { id, kind, text, details, action } (id)}
    <div class={["notice", kind]} role={kind === "error" ? "alert" : "status"}>
      {#if kind === "error"}<Icon name="alertTriangle" size={20} />{/if}
      <div class="text">
        <p>{text}</p>
        {#if details}
          <details>
            <summary>Show which</summary>
            <ul>
              {#each details as line, index (index)}<li>{line}</li>{/each}
            </ul>
          </details>
        {/if}
      </div>
      {#if action}
        <button type="button" class="button" onclick={action.run}>{action.label}</button>
      {/if}
      <IconButton
        icon="x"
        label="Dismiss"
        tip="below"
        align="end"
        onclick={() => app.dismiss(id)}
      />
    </div>
  {/each}
</div>

<style>
  .notices {
    flex-shrink: 0;
    max-height: 40%;
    overflow-y: auto;
  }
  .notice {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--rule);
    background: var(--paper);
  }
  .error {
    border: 2px solid var(--ink);
    font-weight: 600;
  }
  .text {
    flex: 1 1 14rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  details {
    font-weight: 400;
  }
  ul {
    max-height: 10rem;
    padding-top: 0.25rem;
    overflow-y: auto;
  }
</style>
