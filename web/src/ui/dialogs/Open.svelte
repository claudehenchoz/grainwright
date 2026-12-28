<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "../app.svelte";
  import Dialog from "../controls/Dialog.svelte";
  import Notices from "../Notices.svelte";
  import OpenForm from "../OpenForm.svelte";

  const app = getApp();
  const close = () => (app.dialog = null);
</script>

<Dialog title={app.frames ? "Add images" : "Open an image"} onclose={close}>
  <Notices />
  <OpenForm ondone={close} />
  {#if app.frames}<p class="note">New frames go to the end of the batch.</p>{/if}
</Dialog>
