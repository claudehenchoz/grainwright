<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import type { Recipe, RGB, RGBA } from "../../session/types";
  import { getApp } from "../app.svelte";
  import Check from "../controls/Check.svelte";
  import Icon from "../controls/Icon.svelte";
  import IconButton from "../controls/IconButton.svelte";
  import NumberField from "../controls/NumberField.svelte";
  import Picker from "../controls/Picker.svelte";
  import Problem from "../controls/Problem.svelte";
  import Switch from "../controls/Switch.svelte";
  import { css, hex, type Preset, PRESETS } from "../names";
  import HexField from "./HexField.svelte";
  import Swatches from "./Swatches.svelte";

  const SOURCES = [
    { id: "fixed", name: "Fixed" },
    { id: "auto", name: "From image" },
  ] as const;
  const COUNTS = [2, 4, 8, 16, 32, 64, 128, 256] as const;
  /** More rows than this would need a lot of scrolling. */
  const MAX_ROWS = 16;

  const app = getApp();
  const uid = $props.id();
  const palette = $derived(app.recipe.palette);
  const recolor = $derived(app.recipe.recolor);
  const colors = $derived(palette.kind === "fixed" ? palette.colors : []);
  const preset = $derived(
    PRESETS.find((p) => same(p.colors, colors) && same(p.recolor ?? [], recolor ?? [])),
  );
  let problem = $state<string | null>(null);
  let selected = $state(0);
  let text = $state<string | null>(null);
  const rows = $derived(
    colors.length > MAX_ROWS ? [Math.min(selected, colors.length - 1)] : [...colors.keys()],
  );

  $effect.pre(() => {
    void palette;
    problem = null;
  });

  function same(a: readonly number[][], b: readonly number[][]) {
    return a.length === b.length && a.every((color, i) => color.join() === b[i]!.join());
  }

  const patch = (colors: RGB[], recolor: RGBA[] | null): Partial<Recipe> => ({
    palette: { kind: "fixed", colors },
    recolor,
  });
  const opaque = (list: readonly RGB[]) => list.map(([r, g, b]): RGBA => [r, g, b, 255]);

  function setSource(kind: "fixed" | "auto") {
    if (kind === "auto") app.apply({ palette: { kind, count: 16 }, recolor: null });
    else app.apply(patch(app.fixed?.colors ?? PRESETS[0]!.colors, app.fixed?.recolor ?? null));
  }

  function setColor(index: number, color: RGB) {
    app.session.preview({ palette: { kind: "fixed", colors: colors.with(index, color) } });
  }

  function setShown(index: number, [r, g, b, a]: readonly number[]) {
    const old = recolor![index]!;
    app.session.preview({ recolor: recolor!.with(index, [r!, g!, b!, a ?? old[3]]) });
  }

  function add() {
    const used = new Set(colors.map(hex));
    // The first gray that is not in the palette yet, starting from the middle.
    const free = Array.from({ length: 128 }, (_, i) => [128 + i, 127 - i]).flat();
    const gray = free.find((v) => !used.has(hex([v, v, v]))) ?? 128;
    const color: RGB = [gray, gray, gray];
    selected = colors.length;
    app.apply(patch([...colors, color], recolor && [...recolor, ...opaque([color])]));
  }

  function remove(index: number) {
    app.apply(patch(colors.toSpliced(index, 1), recolor && recolor.toSpliced(index, 1)));
  }

  function useText() {
    try {
      const next = app.session.core
        .parsePalette(text!, false)
        .map(([r, g, b]): RGB => [r, g, b]);
      const shown = recolor && next.map((c, i) => recolor[i] ?? opaque([c])[0]!);
      const error = app.session.apply(patch(next, shown));
      if (error) throw error;
      text = null;
      problem = null;
    } catch (error) {
      problem = (error as { message: string }).message;
    }
  }
</script>

<div class="stack">
  <div class="source">
    <Switch label="Palette source" options={SOURCES} value={palette.kind} onchoose={setSource} />
    {#if palette.kind === "fixed"}
      <Picker
        label="Preset"
        options={PRESETS}
        value={preset?.id ?? null}
        current={preset?.name ?? "Your own colors"}
        onpreview={(p: Preset) => app.session.preview(patch(p.colors, p.recolor))}
        onchoose={(p: Preset) => app.apply(patch(p.colors, p.recolor))}
        oncancel={() => app.session.cancelPreview()}
      >
        {#snippet picture(p)}<Swatches small colors={p.recolor ?? p.colors} />{/snippet}
      </Picker>
    {:else}
      <div class="count">
        <label for="{uid}-count">Colors</label>
        <select
          id="{uid}-count"
          class="field"
          value={palette.count}
          onchange={(event) => {
            const count = Number(event.currentTarget.value) as (typeof COUNTS)[number];
            app.apply({ palette: { kind: "auto", count } });
          }}
        >
          {#each COUNTS as count (count)}<option value={count}>{count}</option>{/each}
        </select>
      </div>
    {/if}
  </div>

  {#if palette.kind === "fixed"}
    {#if colors.length > MAX_ROWS}
      <div class="grid" role="group" aria-label="Colors">
        {#each colors as color, index (index)}
          <button
            type="button"
            aria-label="Color {index + 1}, {hex(color)}"
            aria-pressed={index === rows[0]}
            style:background={css(color)}
            onclick={() => (selected = index)}
          ></button>
        {/each}
      </div>
    {/if}

    <div class={["colors", { two: recolor }]}>
      {#if recolor}
        <div class="heads note">
          <span>Dither with</span><span>Show as</span><span>Opacity, %</span>
        </div>
      {/if}
      {#each rows as index (index)}
        {const color = $derived(colors[index]!)}
        {const shown = $derived(recolor?.[index])}
        <div class="color">
          <HexField
            label="Color {index + 1}"
            {color}
            onpreview={(next) => setColor(index, next)}
            oncommit={() => app.session.commit()}
            onproblem={(next) => (problem = next)}
          />
          {#if shown}
            <span class="second">
              <span class="lead note" aria-hidden="true">Show as, with opacity in %</span>
              <HexField
                label="Color {index + 1} shown as"
                color={shown}
                onpreview={(next) => setShown(index, next)}
                oncommit={() => app.session.commit()}
                onproblem={(next) => (problem = next)}
              />
              <NumberField
                label="Color {index + 1} opacity"
                unit="percent"
                value={Math.round((shown[3] / 255) * 100)}
                min={0}
                max={100}
                onproblem={(next) => (problem = next)}
                oncommit={(percent) => {
                  setShown(index, [...shown.slice(0, 3), Math.round((percent! * 255) / 100)]);
                  app.session.commit();
                }}
              />
            </span>
          {/if}
          <IconButton
            icon="trash2"
            label="Remove color {index + 1}"
            hint={colors.length <= 2 ? "a palette needs 2" : undefined}
            align="end"
            disabled={colors.length <= 2}
            onclick={() => remove(index)}
          />
        </div>
      {/each}
    </div>
    {#if text === null}<Problem text={problem} />{/if}

    <div class="inline">
      <button type="button" class="button" disabled={colors.length >= 256} onclick={add}>
        <Icon name="plus" />Add color
      </button>
      <button
        type="button"
        class="button"
        aria-expanded={text !== null}
        onclick={() => (text = text === null ? colors.map(hex).join(" ") : null)}
      >
        Edit as text
      </button>
      <Check
        label="Recolor"
        checked={recolor !== null}
        onchange={(on) => app.apply({ recolor: on ? opaque(colors) : null })}
      />
    </div>
    {#if recolor}<p class="note">Colors are swapped after dithering.</p>{/if}
    {#if colors.length >= 256}<p class="note">256 colors is the maximum.</p>{/if}

    {#if text !== null}
      <div class="stack">
        <label for="{uid}-text">Colors, separated by spaces</label>
        <textarea
          id="{uid}-text"
          class="field"
          spellcheck="false"
          autocomplete="off"
          aria-invalid={problem !== null}
          aria-describedby="{uid}-formats"
          bind:value={text}
        ></textarea>
        <p id="{uid}-formats" class="note">
          Hex values, names such as navy, r,g,b values, or a gray from 0 to 255
        </p>
        <Problem text={problem} />
        <div class="inline">
          <button type="button" class="button" onclick={useText}>Use these colors</button>
        </div>
      </div>
    {/if}
  {:else}
    {#if app.state.resolvedPalette}
      {const found = $derived(app.state.resolvedPalette)}
      <div role="img" aria-label="Colors found: {found.map(hex).join(', ')}">
        <Swatches small={found.length > 32} colors={found} />
      </div>
      <div class="inline">
        <button type="button" class="button" onclick={() => app.apply(patch(found, null))}>
          Keep these colors
        </button>
      </div>
    {/if}
    {#if app.frames}
      <p class="note">
        Each frame gets its own colors. Keep these colors to use the same ones for every frame.
      </p>
    {/if}
  {/if}
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(1.5rem, 1fr));
    gap: 4px;
    max-height: 16rem;
    padding: 4px;
    margin: -4px;
    overflow-y: auto;
  }
  .grid button {
    min-height: 1.5rem;
    padding: 0;
    border: 1px solid var(--control);
    forced-color-adjust: none;
  }
  .grid button:hover {
    border-color: var(--ink);
  }
  .grid button[aria-pressed="true"] {
    border: 2px solid var(--paper);
    outline: 2px solid var(--ink);
  }
  .source {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .source > :global(:last-child) {
    flex: 1 1 9rem;
  }
  .count {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .colors {
    display: grid;
    gap: 0.25rem 0.75rem;
  }
  .colors:not(.two) {
    grid-template-columns: repeat(auto-fill, minmax(calc(2 * var(--height) + 4.75rem), 1fr));
  }
  .color,
  .heads,
  .second {
    display: grid;
    gap: 0.25rem;
    align-items: center;
  }
  .color {
    grid-template-columns: var(--height) minmax(0, 1fr) var(--height);
  }
  .two .color {
    grid-template-columns: var(--height) minmax(0, 1fr) minmax(0, 2.4fr) var(--height);
  }
  .second {
    grid-template-columns: var(--height) minmax(0, 1.4fr) minmax(0, 1fr);
  }
  .lead {
    display: none;
    grid-column: 1 / -1;
  }
  .heads {
    grid-template-columns: minmax(0, 6.25rem) minmax(0, 1fr) 5.25rem;
  }
  @media (pointer: coarse) {
    .grid {
      grid-template-columns: repeat(auto-fill, minmax(2.75rem, 1fr));
    }
    .grid button {
      min-height: 2.75rem;
    }
    /* Two lines for each color, because everything is larger. */
    .heads {
      display: none;
    }
    .lead {
      display: block;
    }
    .two .color {
      grid-template-columns: var(--height) minmax(0, 1fr) var(--height);
      padding-bottom: 0.5rem;
      border-bottom: 1px solid var(--rule);
    }
    .second {
      grid-row: 2;
      grid-column: 1 / -1;
    }
  }
</style>
