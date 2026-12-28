<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import type { AppError } from "../../session/types";

  type Props = {
    /** What the field is for, if there is no visible label for `id`. */
    label?: string;
    id?: string;
    value: number | null;
    /** Shown instead of a missing value. */
    placeholder?: string;
    /** Whether an empty field means `null`. */
    optional?: boolean;
    /** Shows 0.5 as 50. */
    percent?: boolean;
    integer?: boolean;
    min?: number;
    max?: number;
    unit?: string;
    disabled?: boolean;
    /** Returns why a value cannot be used. */
    oncommit(value: number | null): AppError | null | void;
    /** Where to show a problem, if there is no room below the field. */
    onproblem?(problem: string | null): void;
  };
  let {
    label,
    id,
    value,
    placeholder,
    optional = false,
    percent = false,
    integer = false,
    min = -Infinity,
    max = Infinity,
    unit,
    disabled = false,
    oncommit,
    onproblem,
  }: Props = $props();

  const uid = $props.id();
  let text = $state<string | null>(null);
  let problem = $state<string | null>(null);

  const shown = $derived(
    value === null ? "" : String(percent ? Math.round(value * 1000) / 10 : value),
  );
  const dirty = $derived(text !== null && text !== shown);

  // An outside change, such as undo, replaces whatever was typed.
  $effect.pre(() => {
    void shown;
    text = null;
    report(null);
  });

  function report(next: string | null) {
    problem = next;
    onproblem?.(next);
  }

  function commit() {
    if (!dirty) {
      restore();
      return;
    }
    const typed = text!.trim().replace(/%$/, "").replace(",", ".");
    if (typed === "" && optional) {
      finish(oncommit(null));
      return;
    }
    const number = Number(typed);
    const range = `from ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}`;
    if (typed === "" || !Number.isFinite(number)) report("Enter a number.");
    else if (integer && !Number.isInteger(number)) report("Enter a whole number.");
    else if (number < min || number > max) {
      report(Number.isFinite(max) ? `Enter a number ${range}.` : `Enter at least ${min}.`);
    } else finish(oncommit(percent ? number / 100 : number));
  }

  function finish(error: AppError | null | void) {
    if (error) report(error.message);
    else restore();
  }

  function restore() {
    text = null;
    report(null);
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Enter") commit();
    if (event.key === "Escape" && dirty) {
      restore();
      // Keeps a surrounding dialog open.
      event.preventDefault();
      event.stopPropagation();
    }
  }
</script>

<input
  {id}
  class="field number"
  type="text"
  inputmode={min < 0 ? "text" : integer ? "numeric" : "decimal"}
  autocomplete="off"
  spellcheck="false"
  aria-label={label && unit ? `${label}, ${unit}` : label}
  aria-invalid={problem !== null}
  aria-describedby={problem ? `${uid}-problem` : undefined}
  data-dirty={dirty}
  {placeholder}
  {disabled}
  bind:value={() => text ?? shown, (typed) => (text = typed)}
  onblur={commit}
  {onkeydown}
/>
{#if problem && !onproblem}
  <p id="{uid}-problem" class="problem">{problem}</p>
{:else if problem}
  <span id="{uid}-problem" class="visually-hidden">{problem}</span>
{/if}

<style>
  .problem {
    grid-column: 1 / -1;
    margin-top: 0.25rem;
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1rem;
  }
</style>
