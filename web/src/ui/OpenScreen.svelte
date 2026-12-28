<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "./app.svelte";
  import Strip from "./controls/Strip.svelte";
  import Notices from "./Notices.svelte";
  import OpenForm from "./OpenForm.svelte";

  const app = getApp();
  const { method, strength } = app.session.core.defaultRecipe;
  const touch = matchMedia("(pointer: coarse)").matches;
  const key = /Mac/.test(navigator.platform) ? "Cmd" : "Ctrl";
</script>

<main>
  <Notices />
  <div class="content">
    <h1>Open an image to dither.</h1>
    <OpenForm />
    <div class="notes">
      {#if !touch}<p>You can also drop files here or paste with {key}+V.</p>{/if}
      <p>Images are processed on this device. Nothing is uploaded.</p>
    </div>
  </div>
  <Strip {method} {strength} height={96} />
</main>

<style>
  main {
    display: flex;
    flex: 1 1 0;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
  }
  .content {
    display: grid;
    flex: 1 0 auto;
    grid-template-columns: minmax(0, 1fr);
    gap: 2rem;
    align-content: center;
    padding: 3rem var(--pad);
  }
  h1 {
    max-width: 12ch;
    font: 400 4rem / 1 var(--serif);
  }
  .notes {
    color: var(--muted);
  }
  @media (min-width: 1100px) {
    .content {
      /* The headline and the form each start on a column of a shared grid. */
      grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
      column-gap: 2rem;
      align-items: start;
    }
    h1 {
      grid-row: 1 / 3;
    }
  }
  @media (max-width: 767px) {
    .content {
      gap: 1.5rem;
      padding-block: 2rem;
    }
    h1 {
      font-size: 2.5rem;
    }
  }
</style>
