<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import type { Method } from "../../session/types";
  import { getApp } from "../app.svelte";
  import Check from "../controls/Check.svelte";
  import Icon from "../controls/Icon.svelte";
  import NumberField from "../controls/NumberField.svelte";
  import Picker from "../controls/Picker.svelte";
  import Problem from "../controls/Problem.svelte";
  import Slider from "../controls/Slider.svelte";
  import Strip from "../controls/Strip.svelte";
  import Switch from "../controls/Switch.svelte";
  import { isGray, matrixName } from "../names";

  type Of<K extends Method["kind"]> = Extract<Method, { kind: K }>;
  type Range = Of<"random">["range"];
  const METHODS = [
    { id: "diffusion", name: "Diffusion" },
    { id: "ordered", name: "Ordered" },
    { id: "bayer", name: "Bayer" },
    { id: "random", name: "Random" },
  ] as const;
  const SIZES = ["2x2", "4x4", "8x8", "16x16", "3x3", "5x3", "3x5"];
  const POWERS = [1, 2, 4, 8, 16, 32, 64, 128, 256];
  const CHANNELS = [
    { id: "r", name: "Red" },
    { id: "g", name: "Green" },
    { id: "b", name: "Blue" },
  ] as const;
  const CUSTOM = { id: "", name: "Custom matrix" };

  const app = getApp();
  const uid = $props.id();
  const { matrices } = app.session.core;
  const recipe = $derived(app.recipe);
  const method = $derived(recipe.method);
  const palette = $derived(
    recipe.palette.kind === "fixed" ? recipe.palette.colors : app.state.resolvedPalette,
  );
  const size = $derived(method.kind === "bayer" ? `${method.x}x${method.y}` : "");
  let other = $state(false);
  let problem = $state<string | null>(null);

  const distorts = $derived(
    (method.kind === "ordered" || method.kind === "bayer") &&
      recipe.strength === 1 &&
      !isGray(recipe.palette),
  );

  function standard(kind: Method["kind"]): Method {
    switch (kind) {
      case "diffusion":
        return { kind, matrix: "FloydSteinberg", serpentine: true };
      case "ordered":
        return { kind, matrix: "ClusteredDot4x4" };
      case "bayer":
        return { kind, x: 4, y: 4 };
      case "random":
        return { kind, seed: newSeed(), varyPerFrame: true, range: { mode: "uniform", min: -0.5, max: 0.5 } };
    }
  }

  const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]!;

  function setMethod(kind: Method["kind"]) {
    app.apply(app.methods[kind] ?? { method: standard(kind), strength: 1 });
  }

  function withMatrix(current: Of<"ordered" | "diffusion">, id: string): Method {
    return { ...current, matrix: id };
  }

  function setBayer(value: string) {
    other = value === "other";
    if (other) return;
    const [x, y] = value.split("x").map(Number);
    app.apply({ method: { kind: "bayer", x: x!, y: y! } });
  }

  function setPower(side: "x" | "y", value: number) {
    const current = method as Of<"bayer">;
    const next = { ...current, [side]: value };
    // The other side may still be 3 or 5, which only a few sizes can have.
    const opposite = side === "x" ? "y" : "x";
    if (!POWERS.includes(next[opposite])) next[opposite] = 4;
    if (next.x * next.y === 1) next[opposite] = 2;
    app.apply({ method: next });
  }

  function setLimit(range: Range) {
    return app.session.apply({ method: { ...(method as Of<"random">), range } });
  }

  function splitChannels(split: boolean) {
    const { range } = method as Of<"random">;
    if (split && range.mode === "uniform") {
      const pair: [number, number] = [range.min, range.max];
      setLimit({ mode: "rgb", r: pair, g: pair, b: pair });
    } else if (range.mode === "rgb") {
      setLimit({ mode: "uniform", min: range.r[0], max: range.r[1] });
    }
  }
</script>

<div class="stack">
  <Strip {method} strength={recipe.strength} {palette} recolor={recipe.recolor} height={28} />

  <Switch label="Method" options={METHODS} value={method.kind} onchoose={setMethod} />

  {#if method.kind === "ordered" || method.kind === "diffusion"}
    {const { kind, matrix } = $derived(method)}
    {const options = $derived([...matrices[kind].map(({ id }) => ({ id, name: matrixName(id) })), CUSTOM])}
    <Picker
      label="Matrix"
      {options}
      value={typeof matrix === "string" ? matrix : CUSTOM.id}
      current={typeof matrix === "string" ? matrixName(matrix) : CUSTOM.name}
      title={(option) => option.id || undefined}
      onpreview={({ id }) => {
        if (id) app.session.preview({ method: withMatrix(method, id) });
        else app.session.cancelPreview();
      }}
      onchoose={({ id }) => {
        if (id) app.apply({ method: withMatrix(method, id) });
        else app.dialog = "matrix";
      }}
      oncancel={() => app.session.cancelPreview()}
    >
      {#snippet picture({ id })}
        {#if id}
          <Strip method={withMatrix(method, id)} height={20} keep={id} />
        {:else}
          <span class="hint">Enter your own as JSON</span>
        {/if}
      {/snippet}
    </Picker>
  {/if}

  {#if method.kind === "diffusion"}
    <Check
      label="Serpentine"
      note="Alternate direction on each row"
      checked={method.serpentine}
      onchange={(serpentine) => app.apply({ method: { ...method, serpentine } })}
    />
  {:else if method.kind === "bayer"}
    <div class="row">
      <label for="{uid}-size">Size</label>
      <select
        id="{uid}-size"
        class="field"
        value={other || !SIZES.includes(size) ? "other" : size}
        onchange={(event) => setBayer(event.currentTarget.value)}
      >
        {#each SIZES as option (option)}<option value={option}>{option}</option>{/each}
        <option value="other">Other</option>
      </select>
    </div>
    {#if other || !SIZES.includes(size)}
      {#each [["x", "Matrix width"], ["y", "Matrix height"]] as const as [side, name] (side)}
        <div class="row">
          <label for="{uid}-{side}">{name}</label>
          <select
            id="{uid}-{side}"
            class="field"
            value={method[side]}
            onchange={(event) => setPower(side, Number(event.currentTarget.value))}
          >
            {#if !POWERS.includes(method[side])}
              <option value={method[side]}>{method[side]}</option>
            {/if}
            {#each POWERS as power (power)}<option value={power}>{power}</option>{/each}
          </select>
        </div>
      {/each}
    {/if}
  {:else if method.kind === "random"}
    {const { range } = $derived(method)}
    <div class="limits">
      <span></span><span>Minimum, %</span><span>Maximum, %</span>
      {#if range.mode === "uniform"}
        <span>Noise</span>
        {#each ["min", "max"] as const as side (side)}
          <NumberField
            label={side === "min" ? "Noise, minimum" : "Noise, maximum"}
            unit="percent"
            percent
            value={range[side]}
            onproblem={(text) => (problem = text)}
            oncommit={(value) => setLimit({ ...range, [side]: value! })}
          />
        {/each}
      {:else}
        {#each CHANNELS as { id, name } (id)}
          <span>{name}</span>
          {#each [0, 1] as const as side (side)}
            <NumberField
              label="{name}, {side === 0 ? 'minimum' : 'maximum'}"
              unit="percent"
              percent
              value={range[id][side]}
              onproblem={(text) => (problem = text)}
              oncommit={(value) =>
                setLimit({ ...range, [id]: range[id].with(side, value!) as [number, number] })}
            />
          {/each}
        {/each}
      {/if}
    </div>
    <Problem text={problem} />
    <Check
      label="Separate red, green, and blue"
      checked={range.mode === "rgb"}
      onchange={splitChannels}
    />
    <div class="row">
      <label for="{uid}-seed">Seed</label>
      <NumberField
        id="{uid}-seed"
        value={method.seed}
        integer
        min={0}
        max={4294967295}
        oncommit={(seed) => app.session.apply({ method: { ...method, seed: seed! } })}
      />
    </div>
    <div class="inline">
      <button
        type="button"
        class="button"
        onclick={() => app.apply({ method: { ...method, seed: newSeed() } })}
      >
        <Icon name="refreshCw" />New seed
      </button>
    </div>
    {#if app.frames}
      <Check
        label="Vary on each frame"
        checked={method.varyPerFrame}
        onchange={(varyPerFrame) => app.apply({ method: { ...method, varyPerFrame } })}
      />
    {/if}
  {/if}

  {#if method.kind !== "random"}
    <Slider
      label="Strength"
      value={recipe.strength}
      standard={1}
      percent
      open
      min={method.kind === "diffusion" ? 0 : -100}
      max={100}
      onpreview={(strength) => app.session.preview({ strength })}
    />
  {/if}
  {#if distorts}
    <div class="inline">
      <p class="note">Full strength often distorts color palettes.</p>
      <button type="button" class="button" onclick={() => app.apply({ strength: 0.64 })}>
        Set to 64%
      </button>
    </div>
  {/if}
</div>

<style>
  .limits {
    display: grid;
    grid-template-columns: minmax(0, 0.8fr) repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
    align-items: center;
  }
  .hint {
    font-size: 0.75rem;
  }
</style>
