<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  type Props = {
    label: string;
    note?: string;
    checked: boolean;
    disabled?: boolean;
    onchange(checked: boolean): void;
  };
  let { label, note, checked, disabled = false, onchange }: Props = $props();
  const uid = $props.id();
</script>

<div>
  <label>
    <input
      type="checkbox"
      {disabled}
      bind:checked={() => checked, onchange}
      aria-describedby={note ? uid : undefined}
    />
    {label}
  </label>
  {#if note}<p id={uid} class="note">{note}</p>{/if}
</div>

<style>
  label {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    min-height: var(--height);
  }
  input {
    position: relative;
    flex-shrink: 0;
    width: 1rem;
    height: 1rem;
    margin: 0;
    appearance: none;
    border: 1px solid var(--control);
    background: var(--paper);
  }
  label:hover input:enabled {
    border-color: var(--ink);
    background: var(--surround);
  }
  input:checked::after {
    position: absolute;
    inset: 2px;
    background: var(--ink);
    content: "";
  }
  input:disabled {
    border-style: dashed;
  }
  input:disabled::after {
    background: var(--control);
  }
  label:has(:disabled) {
    color: var(--muted);
  }
  .note {
    padding-left: 1.5rem;
  }
  @media (pointer: fine) {
    @container panel (min-width: 18.5rem) {
      div {
        display: flex;
        gap: 0.75rem;
        align-items: center;
      }
      .note {
        padding: 0;
      }
    }
  }
  @media (pointer: coarse) {
    input {
      width: 1.25rem;
      height: 1.25rem;
    }
    .note {
      padding-left: 1.75rem;
    }
  }
  @media (forced-colors: active) {
    input:checked::after {
      background: Highlight;
      forced-color-adjust: none;
    }
  }
</style>
