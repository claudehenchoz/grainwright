<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import type { RGB } from "../../session/types";
  import { getApp } from "../app.svelte";
  import { css, hex } from "../names";

  type Props = {
    /** Such as "Color 3". */
    label: string;
    color: readonly number[];
    onpreview(color: RGB): void;
    oncommit(): void;
    onproblem(problem: string | null): void;
  };
  let { label, color, onpreview, oncommit, onproblem }: Props = $props();

  const app = getApp();
  let text = $state<string | null>(null);
  let wrong = $state(false);
  const shown = $derived(hex(color));

  $effect.pre(() => {
    void shown;
    text = null;
  });

  function fail(problem: string | null) {
    wrong = problem !== null;
    onproblem(problem);
  }

  function commit() {
    if (text === null || text.trim().toUpperCase() === shown) {
      restore();
      return;
    }
    try {
      const colors = app.session.core.parsePalette(text, false);
      if (colors.length !== 1) throw { message: "Enter one color, such as D42A0C." };
      const [r, g, b] = colors[0]!;
      restore();
      onpreview([r, g, b]);
      oncommit();
    } catch (error) {
      fail((error as { message: string }).message);
    }
  }

  function restore() {
    text = null;
    fail(null);
  }

  function pick(value: string) {
    onpreview([1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) as RGB);
  }
</script>

<span class="swatch" style:background={css(color.slice(0, 3))}>
  <input
    type="color"
    aria-label="{label}, choose"
    value="#{shown.toLowerCase()}"
    oninput={(event) => pick(event.currentTarget.value)}
    onchange={oncommit}
  />
</span>
<input
  class="field mono"
  type="text"
  aria-label="{label}, hex value"
  aria-invalid={wrong}
  autocomplete="off"
  autocapitalize="characters"
  spellcheck="false"
  data-dirty={text !== null && text !== shown}
  bind:value={() => text ?? shown, (typed) => (text = typed)}
  onblur={commit}
  onkeydown={(event) => {
    if (event.key === "Enter") commit();
    if (event.key === "Escape" && text !== null) restore();
  }}
/>

<style>
  .swatch {
    position: relative;
    flex-shrink: 0;
    width: var(--height);
    height: var(--height);
    border: 1px solid var(--control);
    forced-color-adjust: none;
  }
  .swatch:hover {
    border-color: var(--ink);
    border-width: 2px;
  }
  .swatch:has(:focus-visible) {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
  .swatch input {
    position: absolute;
    inset: -1px;
    width: var(--height);
    height: var(--height);
    padding: 0;
    border: 0;
    opacity: 0;
  }
  .field {
    padding-inline: 0.25rem;
    text-align: center;
  }
</style>
