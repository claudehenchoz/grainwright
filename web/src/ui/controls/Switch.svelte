<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts" generics="T extends string">
  type Props = {
    label: string;
    options: readonly { id: T; name: string }[];
    value: T;
    onchoose(id: T): void;
  };
  let { label, options, value, onchoose }: Props = $props();
  const uid = $props.id();
</script>

<fieldset>
  <legend class="visually-hidden">{label}</legend>
  {#each options as { id, name } (id)}
    <label>
      <input
        type="radio"
        name={uid}
        checked={id === value}
        onchange={() => onchoose(id)}
      />
      <span>{name}</span>
    </label>
  {/each}
</fieldset>

<style>
  fieldset {
    display: flex;
    min-width: 0;
    border: 1px solid var(--control);
  }
  label {
    position: relative;
    flex: 1 1 auto;
  }
  label + label {
    border-left: 1px solid var(--control);
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
  }
  span {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: calc(var(--height) - 2px);
    padding: 0 0.25rem;
    font-weight: 500;
  }
  label:hover span {
    background: var(--surround);
  }
  input:checked + span {
    background: var(--ink);
    color: var(--paper);
  }
  input:focus-visible + span {
    outline: 2px solid var(--ink);
    outline-offset: 3px;
  }
  @media (pointer: coarse) {
    span {
      min-height: var(--height);
    }
  }
  @media (forced-colors: active) {
    input:checked + span {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }
  }
</style>
