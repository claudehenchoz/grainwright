<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import Icon from "../controls/Icon.svelte";
  import Adjust from "./Adjust.svelte";
  import Dither from "./Dither.svelte";
  import Output from "./Output.svelte";
  import Palette from "./Palette.svelte";

  const SECTIONS = [
    { id: "adjust", name: "Adjust", component: Adjust },
    { id: "palette", name: "Palette", component: Palette },
    { id: "dither", name: "Dither", component: Dither },
    { id: "output", name: "Output", component: Output },
  ];

  let { tabs }: { tabs: boolean } = $props();
  const uid = $props.id();
  let chosen = $state(2);
  let closed = $state<Record<string, boolean>>({});
  let list = $state<HTMLElement>();

  function onkeydown(event: KeyboardEvent) {
    const next = {
      ArrowRight: (chosen + 1) % SECTIONS.length,
      ArrowLeft: (chosen + SECTIONS.length - 1) % SECTIONS.length,
      Home: 0,
      End: SECTIONS.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    chosen = next;
    (list?.children[next] as HTMLElement).focus();
  }
</script>

{#if tabs}
  {const { id, component: Section } = $derived(SECTIONS[chosen]!)}
  <div class="tabs" role="tablist" aria-label="Settings" bind:this={list}>
    {#each SECTIONS as section, index (section.id)}
      <button
        type="button"
        role="tab"
        id="{uid}-{section.id}-tab"
        aria-selected={index === chosen}
        aria-controls="{uid}-panel"
        tabindex={index === chosen ? 0 : -1}
        onclick={() => (chosen = index)}
        {onkeydown}
      >
        {section.name}
      </button>
    {/each}
  </div>
  <div class="scroll" role="tabpanel" id="{uid}-panel" aria-labelledby="{uid}-{id}-tab">
    <div class="body"><Section /></div>
  </div>
{:else}
  <div class="scroll">
    {#each SECTIONS as { id, name, component: Section }, index (id)}
      <section aria-labelledby="{uid}-{id}">
        <h2 id="{uid}-{id}">
          <button
            type="button"
            aria-expanded={!closed[id]}
            onclick={() => (closed[id] = !closed[id])}
          >
            <span class="mono">{index + 1}</span>
            <span class="name">{name}</span>
            <Icon name="chevronDown" />
          </button>
        </h2>
        {#if !closed[id]}<div class="body"><Section /></div>{/if}
      </section>
    {/each}
  </div>
{/if}

<style>
  .scroll {
    flex: 1 1 0;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    scroll-padding: 1rem;
  }
  section + section {
    border-top: 1px solid var(--rule);
  }
  h2 button {
    display: grid;
    grid-template-columns: 1.5rem 1fr auto;
    align-items: baseline;
    width: 100%;
    align-content: center;
    min-height: max(2rem, var(--height));
    padding: 0 var(--pad);
    border: 0;
    background: none;
    text-align: left;
  }
  h2 button:hover {
    background: var(--surround);
  }
  h2 button:focus-visible {
    outline-offset: -4px;
  }
  h2 button :global(svg) {
    align-self: center;
    rotate: -90deg;
  }
  h2 button[aria-expanded="true"] :global(svg) {
    rotate: none;
  }
  .name {
    font-size: 1rem;
    font-weight: 600;
  }
  .body {
    container: panel / inline-size;
    margin: 0 var(--pad) max(0.25rem, var(--height) - 2rem);
  }
  [role="tabpanel"] .body {
    margin-top: 1rem;
  }
  .tabs {
    display: grid;
    flex-shrink: 0;
    grid-template-columns: repeat(4, 1fr);
    border-bottom: 1px solid var(--control);
  }
  .tabs button {
    min-height: 2.75rem;
    padding: 0 0.25rem;
    border: 0;
    background: var(--paper);
    font-weight: 500;
  }
  .tabs button:hover {
    background: var(--surround);
  }
  .tabs button[aria-selected="true"] {
    background: var(--ink);
    color: var(--paper);
  }
  .tabs button:focus-visible {
    outline-offset: -4px;
  }
  .tabs button[aria-selected="true"]:focus-visible {
    outline-color: var(--paper);
  }
  @media (max-width: 767px) {
    .scroll {
      scrollbar-gutter: auto;
    }
  }
  @media (max-height: 520px) {
    .scroll {
      flex: none;
      overflow: visible;
    }
  }
  @media (forced-colors: active) {
    .tabs button[aria-selected="true"] {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }
  }
</style>
