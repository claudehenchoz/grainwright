<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import type { AppError } from "../../session/types";
  import { getApp } from "../app.svelte";
  import IconButton from "./IconButton.svelte";
  import NumberField from "./NumberField.svelte";
  import Problem from "./Problem.svelte";

  type Props = {
    label: string;
    value: number;
    /** What the reset button returns to. */
    standard: number;
    /** Percentages for values such as 0.5. */
    percent?: boolean;
    min: number;
    max: number;
    /** Whether the field takes values that the slider does not reach. */
    open?: boolean;
    disabled?: boolean;
    onpreview(value: number): AppError | null;
  };
  let {
    label,
    value,
    standard,
    percent = false,
    min,
    max,
    open = false,
    disabled = false,
    onpreview,
  }: Props = $props();

  const app = getApp();
  const uid = $props.id();
  let problem = $state<string | null>(null);
  let keyed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const scale = $derived(percent ? 100 : 1);
  const position = $derived(Math.max(min, Math.min(max, value * scale)));
  const at = (v: number) => (v - min) / (max - min);
  const zero = $derived(at(Math.max(min, 0)));
  const from = $derived(Math.min(zero, at(position)));
  const to = $derived(Math.max(zero, at(position)));

  function preview(position: number) {
    onpreview(Math.max(min, Math.min(max, position)) / scale);
  }

  function commit() {
    clearTimeout(timer);
    timer = undefined;
    app.session.commit();
  }

  function onkeydown(event: KeyboardEvent) {
    if (!/^(Arrow|Page|Home|End)/.test(event.key)) return;
    keyed = true;
    const step = { ArrowUp: 10, ArrowRight: 10, ArrowDown: -10, ArrowLeft: -10 }[event.key];
    if (event.shiftKey && step) {
      event.preventDefault();
      preview(Math.round(position) + step);
      wait();
    }
  }

  /** Several key presses are one step. */
  function wait() {
    clearTimeout(timer);
    timer = setTimeout(commit, 500);
  }

  $effect(() => () => {
    if (timer) commit();
  });
</script>

<div class={["slider", { disabled }]}>
  <label for={uid}>{label}{percent ? ", %" : ""}</label>
  <div class="track" style:--from={from} style:--to={to} style:--zero={zero}>
    <span class="line"></span>
    <span class="fill"></span>
    {#if min < 0}<span class="tick"></span>{/if}
    <input
      id={uid}
      type="range"
      {min}
      {max}
      {disabled}
      value={position}
      aria-valuetext="{Math.round(position)} percent"
      {onkeydown}
      onpointerdown={() => (keyed = false)}
      oninput={(event) => preview(event.currentTarget.valueAsNumber)}
      onchange={() => (keyed ? wait() : commit())}
      onblur={() => timer && commit()}
    />
  </div>
  <span class="reset">
    {#if value !== standard && !disabled}
      <IconButton
        icon="rotateCcw"
        label="Reset {label.toLowerCase()}"
        align="end"
        onclick={() => {
          onpreview(standard);
          commit();
        }}
      />
    {/if}
  </span>
  <NumberField
    label="{label}, exact value"
    {value}
    {percent}
    min={open ? undefined : min}
    max={open ? undefined : max}
    {disabled}
    onproblem={(text) => (problem = text)}
    oncommit={(typed) => {
      const error = onpreview(typed!);
      if (!error) commit();
      return error;
    }}
  />
  <Problem text={problem} />
</div>

<style>
  .slider {
    display: grid;
    grid-template-columns: minmax(0, 1fr) var(--height) var(--value);
    grid-auto-flow: dense;
    column-gap: 0.25rem;
    align-items: center;
  }
  .reset {
    min-height: var(--height);
  }
  .disabled {
    color: var(--muted);
  }
  .track {
    --thumb: 1rem;
    position: relative;
    grid-row: 2;
    grid-column: 1 / -1;
    height: 1.75rem;
  }
  .line,
  .fill,
  .tick {
    position: absolute;
    top: 50%;
    pointer-events: none;
  }
  .line {
    inset-inline: 0;
    height: 2px;
    margin-top: -1px;
    background: var(--control);
  }
  .fill {
    left: calc(var(--thumb) / 2 + var(--from) * (100% - var(--thumb)));
    width: calc((var(--to) - var(--from)) * (100% - var(--thumb)));
    height: 4px;
    margin-top: -2px;
    background: var(--ink);
  }
  .tick {
    left: calc(var(--thumb) / 2 + var(--zero) * (100% - var(--thumb)) - 1px);
    width: 2px;
    height: 0.75rem;
    margin-top: -0.375rem;
    background: var(--control);
  }
  .disabled :is(.fill, .tick) {
    display: none;
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    appearance: none;
    background: none;
    /* Lets a finger scroll the panel when it starts on a slider. */
    touch-action: pan-y;
  }
  input::-webkit-slider-thumb {
    width: var(--thumb);
    height: var(--thumb);
    appearance: none;
    border: 0;
    background: var(--ink);
  }
  input::-moz-range-thumb {
    width: var(--thumb);
    height: var(--thumb);
    border: 0;
    border-radius: 0;
    background: var(--ink);
  }
  input:hover::-webkit-slider-thumb {
    box-shadow: inset 0 0 0 4px var(--ink), inset 0 0 0 8px var(--paper);
  }
  input:hover::-moz-range-thumb {
    box-shadow: inset 0 0 0 4px var(--ink), inset 0 0 0 8px var(--paper);
  }
  input:disabled::-webkit-slider-thumb {
    background: var(--control);
    box-shadow: none;
  }
  input:disabled::-moz-range-thumb {
    background: var(--control);
    box-shadow: none;
  }
  /* One line where there is room. A finger needs a longer slider. */
  @media (pointer: fine) {
    @container panel (min-width: 18.5rem) {
      .slider {
        grid-template-columns: var(--label) minmax(0, 1fr) var(--height) var(--value);
      }
      .track {
        grid-row: 1;
        grid-column: 2;
      }
    }
  }
  @media (pointer: coarse) {
    .track {
      --thumb: 1.5rem;
      height: 2.75rem;
    }
  }
  @media (forced-colors: active) {
    .line,
    .tick {
      background: CanvasText;
    }
    .fill {
      background: Highlight;
    }
    input::-webkit-slider-thumb {
      forced-color-adjust: none;
      background: ButtonText;
    }
    input::-moz-range-thumb {
      forced-color-adjust: none;
      background: ButtonText;
    }
    input:disabled::-webkit-slider-thumb {
      background: GrayText;
    }
    input:disabled::-moz-range-thumb {
      background: GrayText;
    }
  }
</style>
