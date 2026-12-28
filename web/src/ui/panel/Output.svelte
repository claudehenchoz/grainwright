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
  <div class="row">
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
  </div>
  <Problem text={problem} />
  <p class="note">Repeats each pixel so the pattern stays sharp</p>
  <div class="row">
    <span>Export size</span>
    <span class="mono end">
      {#if size}{size.width.toLocaleString("en-US")} x {size.height.toLocaleString("en-US")}{/if}
    </span>
  </div>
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
  .end {
    text-align: right;
  }
</style>
