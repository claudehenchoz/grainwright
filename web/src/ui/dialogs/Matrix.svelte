<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<script lang="ts">
  import type { Method } from "../../session/types";
  import { getApp, isAppError } from "../app.svelte";
  import Dialog from "../controls/Dialog.svelte";
  import Problem from "../controls/Problem.svelte";
  import Strip from "../controls/Strip.svelte";

  const app = getApp();
  const uid = $props.id();
  const { core } = app.session;
  const close = () => (app.dialog = null);
  const method = app.recipe.method as Extract<Method, { kind: "ordered" | "diffusion" }>;
  let text = $state(start());

  /** The current matrix with its values, one row on each line. */
  function start() {
    const lines = (rows: number[][]) => `[\n  ${rows.map((row) => `[${row.join(", ")}]`).join(",\n  ")}\n]`;
    if (method.kind === "diffusion") {
      const { matrix: current } = method;
      if (typeof current !== "string") return lines(current);
      const { matrix, divisor } = core.matrices.diffusion.find(({ id }) => id === current)!;
      return lines(matrix.map((row) => row.map((weight) => weight / divisor)));
    }
    const { matrix: current } = method;
    const { matrix, max } =
      typeof current === "string"
        ? core.matrices.ordered.find(({ id }) => id === current)!
        : current;
    return `{"max": ${max}, "matrix": ${lines(matrix)}}`;
  }

  const result = $derived.by((): { method: Method } | { problem: string } => {
    try {
      const matrix =
        method.kind === "diffusion"
          ? core.parseMatrix("diffusion", text)
          : core.parseMatrix("ordered", text);
      return { method: { ...method, matrix } as Method };
    } catch (error) {
      if (!isAppError(error)) throw error;
      return { problem: error.message };
    }
  });
</script>

<Dialog title="Custom matrix" wide onclose={close}>
  <label for="{uid}-json">
    {method.kind === "diffusion"
      ? "Weights as JSON, one list for each row"
      : "Cells and their divisor as JSON"}
  </label>
  <textarea
    id="{uid}-json"
    class="field"
    rows="10"
    spellcheck="false"
    autocomplete="off"
    aria-invalid={"problem" in result}
    aria-describedby="{uid}-help"
    bind:value={text}
  ></textarea>
  <p id="{uid}-help" class="note">
    {#if method.kind === "diffusion"}
      The current pixel is just left of the first weight in the top row. Weights that add up to 1
      keep the brightness.
    {:else}
      Every cell is divided by max.
    {/if}
  </p>
  {#if "method" in result}
    <Strip method={result.method} />
  {:else}
    <Problem text={result.problem} />
  {/if}
  <div class="inline">
    <button
      type="button"
      class="button primary"
      disabled={"problem" in result}
      onclick={() => {
        if (!("method" in result)) return;
        if (!app.apply({ method: result.method })) close();
      }}
    >
      Use matrix
    </button>
    <button type="button" class="button" onclick={close}>Cancel</button>
  </div>
</Dialog>
