<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "../app.svelte";
  import Dialog from "../controls/Dialog.svelte";

  const app = getApp();
  const close = () => (app.dialog = null);
</script>

<Dialog title="Apply your latest settings first?" onclose={close}>
  <p>An export uses the same settings for every frame.</p>
  <div class="inline">
    <button
      type="button"
      class="button primary"
      onclick={() => {
        app.session.applyToBatch();
        app.dialog = "export";
      }}
    >
      Apply and export
    </button>
    <button type="button" class="button" onclick={close}>Cancel</button>
  </div>
</Dialog>
