<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import { getApp } from "./app.svelte";
  import Icon from "./controls/Icon.svelte";

  let { ondone }: { ondone?(): void } = $props();
  const app = getApp();
  const uid = $props.id();
  let input: HTMLInputElement;
  let url = $state("");
  let opening = $state(false);

  async function openUrl(event: SubmitEvent) {
    event.preventDefault();
    opening = true;
    const opened = await app.openUrl(url);
    opening = false;
    if (opened) ondone?.();
  }

  function openFiles() {
    const files = [...input.files!];
    // Choosing the same file again must be a change.
    input.value = "";
    if (files.length === 0) return;
    ondone?.();
    void app.openFiles(files);
  }
</script>

<div class="form">
  <div>
    <input
      bind:this={input}
      type="file"
      accept="image/*"
      multiple
      hidden
      aria-label="Image files"
      onchange={openFiles}
    />
    <button type="button" class="button primary" onclick={() => input.click()}>
      <Icon name="upload" />{app.frames ? "Choose images" : "Choose image"}
    </button>
  </div>
  <form onsubmit={openUrl}>
    <label for="{uid}-url">Paste image URL</label>
    <div class="url">
      <input
        id="{uid}-url"
        class="field"
        type="url"
        inputmode="url"
        autocomplete="off"
        required
        bind:value={url}
      />
      <button type="submit" class="button" disabled={opening}>
        {opening ? "Opening" : "Open URL"}
      </button>
    </div>
  </form>
</div>

<style>
  .form,
  form {
    display: grid;
    gap: 1rem;
  }
  form {
    gap: 0.25rem;
    max-width: 30rem;
  }
  .url {
    display: flex;
    gap: 0.5rem;
  }
</style>
