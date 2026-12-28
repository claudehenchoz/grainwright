<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { createSession, type Session } from "../session/session";
  import Workspace from "./Workspace.svelte";

  let loading = $state.raw<Promise<Session>>(createSession());
</script>

{#await loading}
  <main><p role="status">Loading the image engine</p></main>
{:then session}
  <Workspace {session} />
{:catch}
  <main>
    <div class="stack" role="alert">
      <p>The image engine could not be loaded. Check your connection and try again.</p>
      <div>
        <button type="button" class="button primary" onclick={() => (loading = createSession())}>
          Load again
        </button>
      </div>
    </div>
  </main>
{/await}

<style>
  main {
    padding: 1.5rem;
  }
</style>
