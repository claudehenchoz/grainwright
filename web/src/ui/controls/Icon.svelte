<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { type IconName, icons } from "../icons";

  let { name, size = 16 }: { name: IconName; size?: 16 | 20 } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
  {@html icons[name]}
</svg>

<style>
  svg {
    flex-shrink: 0;
    fill: none;
    stroke: currentColor;
    stroke-linecap: butt;
    stroke-linejoin: miter;
    stroke-width: 1.5px;
  }
  svg :global(*) {
    vector-effect: non-scaling-stroke;
  }
</style>
