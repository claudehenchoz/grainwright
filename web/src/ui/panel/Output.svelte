<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "../app.svelte";
  import IconButton from "../controls/IconButton.svelte";
  import NumberField from "../controls/NumberField.svelte";
  import Problem from "../controls/Problem.svelte";

  const app = getApp();
  const uid = $props.id();
  const upscale = $derived(app.recipe.upscale);
  const size = $derived(app.exportSize);
  let problem = $state<string | null>(null);
</script>

<div class="stack">
  <div class="upscale" title="Repeats each pixel so the pattern stays sharp">
    <label for="{uid}-upscale">Upscale</label>
    <div class="stepper">
      <IconButton
        icon="minus"
        label="Smaller"
        disabled={upscale <= 1}
        hint={upscale <= 1 ? "1 is the smallest" : undefined}
        onclick={() => app.apply({ upscale: upscale - 1 })}
      />
      <NumberField
        id="{uid}-upscale"
        value={upscale}
        integer
        min={1}
        max={32767}
        onproblem={(text) => (problem = text)}
        oncommit={(value) => app.session.apply({ upscale: value! })}
      />
      <IconButton
        icon="plus"
        label="Larger"
        align="end"
        onclick={() => app.apply({ upscale: upscale + 1 })}
      />
    </div>
    <span class="size">
      <span class="name">Export size</span>
      <span class="mono">
        {#if size}{size.width.toLocaleString("en-US")} x {size.height.toLocaleString("en-US")}{/if}
      </span>
    </span>
  </div>
  <Problem text={problem} />
  {#if app.exportTooLarge}
    <Problem
      text="This is too large to export. The limit is 64 megapixels and 32,767 pixels per side."
    />
  {/if}
</div>

<style>
  .stepper {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 0.25rem;
  }
  .upscale {
    display: grid;
    grid-template-columns: var(--label) minmax(0, 1fr);
    gap: 0.25rem 0.5rem;
    align-items: center;
  }
  .size {
    display: flex;
    grid-column: 1 / -1;
    align-items: center;
    justify-content: space-between;
    min-height: var(--height);
  }
  @media (pointer: fine) {
    @container panel (min-width: 18.5rem) {
      .upscale {
        grid-template-columns: auto minmax(0, 1fr) auto;
      }
      .stepper {
        grid-template-columns: auto 3rem auto;
        justify-content: start;
      }
      .size {
        grid-column: auto;
        font-size: 0.75rem;
      }
      .name {
        position: absolute;
        clip-path: inset(50%);
      }
    }
  }
</style>
