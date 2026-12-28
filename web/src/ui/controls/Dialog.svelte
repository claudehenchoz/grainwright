<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import IconButton from "./IconButton.svelte";

  type Props = { title: string; onclose(): void; children: Snippet; wide?: boolean };
  let { title, onclose, children, wide = false }: Props = $props();

  const uid = $props.id();
  let dialog: HTMLDialogElement;
  let gone = false;

  $effect(() => {
    // The browser returns focus on closing, but only to an element that is left.
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      // The close event comes later, when another dialog may already be open.
      gone = true;
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  class={{ wide }}
  aria-labelledby={uid}
  onclose={() => gone || onclose()}
  onclick={(event) => event.target === dialog && onclose()}
>
  <div class="content">
    <header>
      <h2 id={uid} class="title">{title}</h2>
      <IconButton icon="x" label="Close" tip="below" align="end" onclick={onclose} />
    </header>
    {@render children()}
  </div>
</dialog>

<style>
  dialog {
    width: min(30rem, 100vw - 2rem);
    max-height: calc(100dvh - 2rem);
    padding: 0;
    overflow-y: auto;
    border: 1px solid var(--ink);
    background: var(--paper);
    color: var(--ink);
  }
  .wide {
    width: min(40rem, 100vw - 2rem);
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  .content {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
    padding: var(--pad);
  }
  header {
    display: flex;
    gap: 1rem;
    align-items: start;
    justify-content: space-between;
  }
  h2 {
    min-width: 0;
    text-wrap: balance;
  }
</style>
