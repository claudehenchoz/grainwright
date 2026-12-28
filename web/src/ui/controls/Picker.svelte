<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts" generics="T extends { id: string; name: string }">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    label: string;
    options: readonly T[];
    value: string | null;
    /** The name shown on the button. */
    current: string;
    picture: Snippet<[T]>;
    title?(option: T): string | undefined;
    /** Shows a choice without keeping it. */
    onpreview(option: T): void;
    /** Keeps the choice. */
    onchoose(option: T): void;
    /** Goes back to how it was before. */
    oncancel(): void;
  };
  let { label, options, value, current, picture, title, onpreview, onchoose, oncancel }: Props =
    $props();

  const uid = $props.id();
  let open = $state(false);
  let active = $state(0);
  let button: HTMLButtonElement;
  let list = $state<HTMLUListElement>();

  function show() {
    active = Math.max(0, options.findIndex((option) => option.id === value));
    open = true;
  }

  $effect(() => {
    if (!open) return;
    list?.focus();
    list?.scrollIntoView({ block: "nearest" });
  });
  $effect(() => {
    if (open) list?.children[active]?.scrollIntoView({ block: "nearest" });
  });

  function choose(index: number) {
    open = false;
    button.focus();
    onchoose(options[index]!);
  }

  function cancel(refocus: boolean) {
    if (!open) return;
    open = false;
    if (refocus) button.focus();
    oncancel();
  }

  function onkeydown(event: KeyboardEvent) {
    const last = options.length - 1;
    const next = {
      ArrowDown: Math.min(active + 1, last),
      ArrowUp: Math.max(active - 1, 0),
      Home: 0,
      End: last,
    }[event.key];
    if (next !== undefined) {
      active = next;
      onpreview(options[next]!);
    } else if (event.key === "Enter" || event.key === " ") choose(active);
    else if (event.key === "Escape") cancel(true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<div class="picker">
  <button
    bind:this={button}
    type="button"
    class="field"
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-label="{label}: {current}"
    onpointerdown={(event) => {
      // Otherwise the list would lose focus and close before the click.
      if (open) event.preventDefault();
    }}
    onclick={() => (open ? cancel(true) : show())}
  >
    <span>{current}</span>
    <Icon name="chevronDown" />
  </button>
  {#if open}
    <ul
      bind:this={list}
      role="listbox"
      tabindex="0"
      aria-label={label}
      aria-activedescendant="{uid}-{active}"
      {onkeydown}
      onblur={() => cancel(false)}
    >
      {#each options as option, index (option.id)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id="{uid}-{index}"
          role="option"
          aria-selected={index === active}
          title={title?.(option)}
          onpointerdown={(event) => event.pointerType === "mouse" && event.preventDefault()}
          onclick={() => choose(index)}
        >
          <span class="name">{option.name}</span>
          {@render picture(option)}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .picker {
    position: relative;
    min-width: 0;
  }
  button {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    justify-content: space-between;
    text-align: left;
  }
  button[aria-expanded="true"] {
    border-color: var(--ink);
  }
  ul {
    position: absolute;
    z-index: 1;
    top: 100%;
    right: 0;
    width: max(100%, min(18rem, 100cqw));
    max-height: 20rem;
    overflow-y: auto;
    border: 1px solid var(--ink);
    background: var(--paper);
  }
  li {
    display: grid;
    gap: 0.25rem;
    padding: 0.5rem;
    cursor: pointer;
  }
  li + li {
    border-top: 1px solid var(--rule);
  }
  li:hover {
    background: var(--surround);
  }
  li[aria-selected="true"] {
    background: var(--ink);
    color: var(--paper);
  }
  .name {
    overflow-wrap: anywhere;
  }
  @media (forced-colors: active) {
    li[aria-selected="true"] {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }
  }
</style>
