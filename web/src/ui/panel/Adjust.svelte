<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "../app.svelte";
  import Check from "../controls/Check.svelte";
  import IconButton from "../controls/IconButton.svelte";
  import NumberField from "../controls/NumberField.svelte";
  import Problem from "../controls/Problem.svelte";
  import Slider from "../controls/Slider.svelte";
  import { isGray } from "../names";

  const app = getApp();
  const uid = $props.id();
  const recipe = $derived(app.recipe);
  const resize = $derived(recipe.resize);
  const shown = $derived(app.state.outputSize);
  let unlinked = $state(false);
  const linked = $derived(!unlinked && (resize.width === null || resize.height === null));
  const problems = $state<{ width: string | null; height: string | null }>({
    width: null,
    height: null,
  });

  const forced = $derived(isGray(recipe.palette));
  const gray = $derived(app.state.grayscaleActive);
  // GIF and BMP files cannot say how the camera was held.
  const canTurn = $derived(!/\.(gif|bmp)$/i.test(app.source?.name ?? ""));

  function setSide(side: "width" | "height", value: number | null) {
    const other = side === "width" ? "height" : "width";
    // While linked, the other side follows. Otherwise it stays as shown.
    const rest = linked || value === null ? null : (resize[other] ?? shown?.[other] ?? null);
    return app.session.apply({ resize: { [side]: value, [other]: rest } as typeof resize });
  }

  function toggleLink() {
    if (!linked) {
      unlinked = false;
      if (resize.height !== null && resize.width !== null) {
        app.apply({ resize: { width: resize.width, height: null } });
      }
      return;
    }
    unlinked = true;
  }
</script>

<div class="stack">
  <div class="size">
    {#each ["width", "height"] as const as side (side)}
      <label class={side} for="{uid}-{side}">{side === "width" ? "Width" : "Height"}</label>
      <div class="{side}-field">
        <NumberField
          id="{uid}-{side}"
          value={resize[side] ?? (app.frames ? null : (shown?.[side] ?? null))}
          placeholder={app.frames ? "Auto" : undefined}
          integer
          optional
          min={1}
          max={32767}
          onproblem={(text) => (problems[side] = text)}
          oncommit={(value) => setSide(side, value)}
        />
      </div>
    {/each}
    <div class="link">
      <IconButton
        icon="link"
        label="Link width and height"
        aria-pressed={linked}
        onclick={toggleLink}
      />
    </div>
    <div class="reset">
      {#if resize.width !== null || resize.height !== null}
        <IconButton
          icon="rotateCcw"
          label="Reset size"
          align="end"
          onclick={() => {
            unlinked = false;
            app.apply({ resize: { width: null, height: null } });
          }}
        />
      {/if}
    </div>
  </div>
  <Problem text={problems.width ?? problems.height} />
  {#if app.frames}<p class="note">Applies to every frame.</p>{/if}

  <Check
    label="Grayscale"
    checked={gray}
    disabled={forced}
    note={forced
      ? "On because the palette is gray"
      : gray
        ? "Saturation is not used"
        : undefined}
    onchange={(grayscale) => {
      // Without this, a saturation of -100 would keep it on.
      const saturation = !grayscale && recipe.saturation === -100 ? 0 : recipe.saturation;
      app.apply({ grayscale, saturation });
    }}
  />
  <Slider
    label="Saturation"
    value={recipe.saturation}
    standard={0}
    min={-100}
    max={100}
    disabled={gray && recipe.saturation !== -100}
    onpreview={(saturation) => app.session.preview({ saturation })}
  />
  <Slider
    label="Contrast"
    value={recipe.contrast}
    standard={0}
    min={-100}
    max={100}
    onpreview={(contrast) => app.session.preview({ contrast })}
  />
  <Slider
    label="Brightness"
    value={recipe.brightness}
    standard={0}
    min={-100}
    max={100}
    onpreview={(brightness) => app.session.preview({ brightness })}
  />
  {#if canTurn}
    <Check
      label="Rotate using photo data"
      checked={app.source?.applyExif ?? true}
      onchange={(on) => app.session.setApplyExif(on)}
    />
  {/if}
</div>

<style>
  .size {
    display: grid;
    grid-template:
      "width width-field link" auto
      "height height-field reset" auto / var(--label) minmax(0, 1fr) var(--height);
    gap: 0.5rem;
    align-items: center;
  }
  .width {
    grid-area: width;
  }
  .height {
    grid-area: height;
  }
  .width-field {
    grid-area: width-field;
  }
  .height-field {
    grid-area: height-field;
  }
  .link {
    grid-area: link;
  }
  .reset {
    grid-area: reset;
    min-width: var(--height);
    min-height: var(--height);
  }
  @media (pointer: fine) {
    @container panel (min-width: 18.5rem) {
      .size {
        grid-template:
          "width width-field height height-field link reset" auto / auto minmax(0, 1fr)
          auto minmax(0, 1fr) auto auto;
        gap: 0.375rem;
      }
    }
  }
</style>
