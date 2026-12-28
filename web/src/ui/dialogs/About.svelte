<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "../app.svelte";
  import Dialog from "../controls/Dialog.svelte";

  const app = getApp();
  // Set when building, because the address is not known yet.
  const source: string | undefined = import.meta.env.VITE_SOURCE_URL;
</script>

<Dialog title="Grainwright" onclose={() => (app.dialog = null)}>
  <p class="mono">Version {__VERSION__}</p>
  <p>Dithers images in the browser, with exact control over palette and pattern.</p>
  <p>
    Based on <a href="https://github.com/makew0rld/didder">didder</a> and
    <a href="https://github.com/makew0rld/dither">dither</a> by makew0rld. Set in Geist.
  </p>
  <p>
    Free software under the GNU General Public License, version 3 or later. It comes with no
    warranty.
  </p>
  <ul>
    <li>
      {#if source}<a href={source}>Source code</a>{:else}[Source code address not set]{/if}
    </li>
    <li><a href="{import.meta.env.BASE_URL}license.txt">License</a></li>
    <li><a href="{import.meta.env.BASE_URL}notices.txt">Third-party notices</a></li>
  </ul>
</Dialog>

<style>
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1.5rem;
    align-items: baseline;
  }
  li a {
    display: inline-flex;
    align-items: center;
    min-height: var(--height);
  }
</style>
