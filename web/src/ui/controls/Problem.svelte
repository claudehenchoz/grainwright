<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import Icon from "./Icon.svelte";

  let { text, id }: { text: string | null | undefined; id?: string } = $props();
</script>

{#if text}
  <p {id} role="alert"><Icon name="alertTriangle" />{text}</p>
{/if}

<style>
  p {
    display: flex;
    grid-column: 1 / -1;
    gap: 0.5rem;
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1rem;
    overflow-wrap: anywhere;
  }
</style>
