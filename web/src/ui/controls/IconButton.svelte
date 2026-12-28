<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";
  import type { IconName } from "../icons";
  import Icon from "./Icon.svelte";

  type Props = {
    icon: IconName;
    label: string;
    /** Shown in the tooltip, such as a shortcut or why it is disabled. */
    hint?: string;
    tip?: "above" | "below";
    align?: "start" | "center" | "end";
  } & HTMLButtonAttributes;
  let { icon, label, hint, tip = "above", align = "center", ...rest }: Props = $props();
</script>

<span class="holder">
  <button type="button" class="button quiet icon" aria-label={label} {...rest}>
    <Icon name={icon} size={20} />
  </button>
  <span class={["tip", tip, align]} aria-hidden="true">{label}{hint ? ` (${hint})` : ""}</span>
</span>

<style>
  .holder {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
  }
  .tip {
    position: absolute;
    z-index: 2;
    display: none;
    width: max-content;
    max-width: 14rem;
    padding: 0.25rem 0.5rem;
    background: var(--ink);
    color: var(--paper);
    font-size: 0.75rem;
    line-height: 1rem;
    pointer-events: none;
  }
  .above {
    bottom: calc(100% + 6px);
  }
  .below {
    top: calc(100% + 6px);
  }
  .start {
    left: 0;
  }
  .center {
    left: 50%;
    translate: -50%;
  }
  .end {
    right: 0;
  }
  .holder:has(:focus-visible) .tip {
    display: block;
  }
  @media (hover: hover) {
    .holder:hover .tip {
      display: block;
    }
  }
</style>
