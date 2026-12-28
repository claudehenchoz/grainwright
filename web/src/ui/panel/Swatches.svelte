<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { css } from "../names";

  let { colors, small = false }: { colors: readonly (readonly number[])[]; small?: boolean } =
    $props();
</script>

<span class={["swatches", { small }]} aria-hidden="true">
  {#each colors as color, index (index)}<i style:background={css(color)}></i>{/each}
</span>

<style>
  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    forced-color-adjust: none;
  }
  i {
    width: 1.5rem;
    height: 1.5rem;
    border: 1px solid var(--control);
  }
  .small i {
    width: 1rem;
    height: 1rem;
  }
</style>
