<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import type { Session } from "../session/session";
  import { App, setApp } from "./app.svelte";
  import About from "./dialogs/About.svelte";
  import Apply from "./dialogs/Apply.svelte";
  import Export from "./dialogs/Export.svelte";
  import Leave from "./dialogs/Leave.svelte";
  import Matrix from "./dialogs/Matrix.svelte";
  import Open from "./dialogs/Open.svelte";
  import Filmstrip from "./Filmstrip.svelte";
  import Footer from "./Footer.svelte";
  import Notices from "./Notices.svelte";
  import OpenScreen from "./OpenScreen.svelte";
  import Panel from "./panel/Panel.svelte";
  import Stage from "./Stage.svelte";
  import TopBar from "./TopBar.svelte";

  let { session }: { session: Session } = $props();
  // svelte-ignore state_referenced_locally
  const app = setApp(new App(session));
  $effect(() => () => app.dispose());

  const phone = new MediaQuery("max-width: 767px");
  const narrow = new MediaQuery("max-width: 1099px");
  const DIALOGS = {
    open: Open,
    export: Export,
    leave: Leave,
    apply: Apply,
    about: About,
    matrix: Matrix,
  };
  const Shown = $derived(app.dialog && DIALOGS[app.dialog]);

  let dropping = $state(0);
  let typing = $state(false);

  const isField = (target: EventTarget | null) =>
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && /^(text|url|search)$/.test(target.type));

  function onkeydown(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "o" && !event.shiftKey) {
      event.preventDefault();
      if (!app.dialog && app.source) app.dialog = "open";
      else document.querySelector<HTMLElement>(".form .primary")?.click();
    } else if (key === "s" && !event.shiftKey) {
      event.preventDefault();
      app.openExport();
    } else if (key === "z" || (key === "y" && !event.shiftKey)) {
      // Unfinished typing has its own undo.
      const field = isField(event.target) ? (event.target as HTMLElement) : null;
      if (app.dialog || (field && field.dataset.dirty !== "false")) return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) app.redo();
      else app.undo();
    }
  }

  function onpaste(event: ClipboardEvent) {
    const data = event.clipboardData;
    if (!data || (isField(event.target) && data.files.length === 0)) return;
    if (app.dialog && app.dialog !== "open") return;
    event.preventDefault();
    app.dialog = null;
    if (data.files.length > 1) void app.openFiles([...data.files]);
    else void app.openPaste(data);
  }

  const hasImage = (event: DragEvent) =>
    !!event.dataTransfer?.types.some((type) => type === "Files" || type === "text/uri-list");

  function ondrop(event: DragEvent) {
    dropping = 0;
    if (!hasImage(event)) return;
    event.preventDefault();
    if (app.dialog && app.dialog !== "open") return;
    app.dialog = null;
    const files = [...event.dataTransfer!.files];
    if (files.length > 0) void app.openFiles(files);
    else void app.openUrl(event.dataTransfer!.getData("text/uri-list").split(/\r?\n/)[0]!);
  }

  // The keyboard of a phone leaves little room, so the footer goes away.
  $effect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const update = () => {
      typing =
        matchMedia("(pointer: coarse)").matches &&
        isField(document.activeElement) &&
        view.height < window.innerHeight * 0.75;
      if (typing) document.activeElement?.scrollIntoView({ block: "nearest" });
    };
    view.addEventListener("resize", update);
    return () => view.removeEventListener("resize", update);
  });
</script>

<svelte:window
  {onkeydown}
  {onpaste}
  {ondrop}
  ondragenter={(event) => hasImage(event) && dropping++}
  ondragleave={(event) => hasImage(event) && (dropping = Math.max(0, dropping - 1))}
  ondragover={(event) => hasImage(event) && event.preventDefault()}
  onbeforeunload={(event) => {
    if (app.source) event.preventDefault();
  }}
/>

<div class="app">
  <TopBar narrow={narrow.current} phone={phone.current} />
  {#if app.source}
    <main>
      <div class="work">
        <Notices />
        {#if phone.current}
          <Stage />
          {#if app.frames}<Filmstrip phone />{/if}
        {:else}
          <Stage>
            {#if app.frames}<Filmstrip phone={false} />{/if}
          </Stage>
        {/if}
      </div>
      <div class="panel">
        <Panel tabs={phone.current} />
        {#if !typing}<Footer />{/if}
      </div>
    </main>
  {:else}
    <OpenScreen />
  {/if}
  {#if dropping > 0}
    <p class="drop"><span>{app.frames ? "Drop to add to batch" : "Drop to open"}</span></p>
  {/if}
</div>

<p class="visually-hidden" aria-live="polite">{app.announcement}</p>

{#if Shown}<Shown />{/if}

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100dvh;
  }
  main {
    display: grid;
    flex: 1 1 0;
    grid-template-rows: minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr) 24rem;
    min-height: 0;
  }
  .work,
  .panel {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .panel {
    border-left: 1px solid var(--rule);
  }
  @media (pointer: fine) {
    .panel {
      --height: 1.75rem;
      --value: 3rem;
      --label: 5.25rem;
    }
  }
  .drop {
    position: fixed;
    inset: 0;
    z-index: 3;
    display: grid;
    place-items: center;
    border: 4px solid var(--ink);
    pointer-events: none;
  }
  .drop span {
    padding: 0.5rem 1rem;
    background: var(--ink);
    color: var(--paper);
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1.5rem;
  }
  @media (max-width: 1099px) {
    main {
      grid-template-columns: minmax(0, 1fr) 20rem;
    }
  }
  /* With a mouse, just wide enough to put each control on one line. */
  @media (min-width: 768px) and (max-width: 1099px) and (pointer: fine) {
    main {
      grid-template-columns: minmax(0, 1fr) 22rem;
    }
  }
  @media (max-width: 767px) {
    main {
      grid-template-rows: 45dvh minmax(0, 1fr);
      grid-template-columns: minmax(0, 1fr);
    }
    .panel {
      border-top: 1px solid var(--rule);
      border-left: 0;
    }
  }
  /* A very low window, such as a laptop at 200% zoom, scrolls as a page. */
  @media (max-height: 520px) {
    .app {
      height: auto;
      min-height: 100dvh;
    }
    main {
      flex: none;
      grid-template-rows: auto;
    }
    .work {
      height: max(16rem, 80dvh);
    }
  }
  @media (max-height: 520px) and (min-width: 768px) {
    .work {
      position: sticky;
      top: 0;
      height: 100dvh;
    }
  }
</style>
