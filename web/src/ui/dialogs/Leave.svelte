<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "../app.svelte";
  import Dialog from "../controls/Dialog.svelte";

  const app = getApp();
  const close = () => (app.dialog = null);
  const number = $derived(app.frameIndex + 1);
  const others = $derived((app.frames?.length ?? 1) - 1);
</script>

<Dialog title="Leave batch" onclose={close}>
  <p>
    {#if others > 0}
      Keep frame {number} and close the other {others === 1 ? "one" : others}? You can undo this.
    {:else}
      Keep this frame as a single image? You can undo this.
    {/if}
  </p>
  <div class="inline">
    <button
      type="button"
      class="button primary"
      onclick={() => {
        close();
        app.session.leaveBatch();
      }}
    >
      Keep frame {number}
    </button>
    <button type="button" class="button" onclick={close}>Stay in batch</button>
  </div>
</Dialog>
