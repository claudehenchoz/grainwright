<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  const uid = $props.id();
  const root = document.documentElement;
  let theme = $state(root.dataset.theme ?? "");

  function choose(next: string) {
    theme = next;
    if (next) root.dataset.theme = next;
    else delete root.dataset.theme;
    try {
      if (next) localStorage.setItem("grainwright-theme", next);
      else localStorage.removeItem("grainwright-theme");
    } catch {
      // Storage can be blocked. The choice then lasts until the page closes.
    }
    // The image area reads its colors when it draws.
    dispatchEvent(new Event("themechange"));
  }
</script>

<div>
  <label for={uid}>Theme</label>
  <select
    id={uid}
    class="field"
    value={theme}
    onchange={(event) => choose(event.currentTarget.value)}
  >
    <option value="">System</option>
    <option value="light">Light</option>
    <option value="dark">Dark</option>
  </select>
</div>

<style>
  div {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  select {
    width: auto;
    flex: 1 1 auto;
  }
</style>
