# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Grainwright is a browser-only image dithering app: a Rust engine compiled to WebAssembly, and a Svelte 5 interface. There is no backend.

[SPEC.md](SPEC.md) defines the engine, session, and batch behavior. [DESIGN.md](DESIGN.md) defines the interface, including wording and accessibility. Read the relevant section before changing behavior, and update it in the same commit.

## Commands

From the repository root:

```sh
cargo test --release                                  # engine tests; the first run downloads test images with curl
cargo test --release -p grainwright-core standout     # tests whose name contains "standout"
cargo test --release -p grainwright-core --test pipeline   # one file in crates/grainwright-core/tests
cargo clippy --all-targets
cargo fmt
```

From `web/`, after `npm ci`:

```sh
npm run build:wasm      # rebuild the engine; needed after every Rust change, or the app and browser tests use the old one
npm run dev
npm run build           # license notices, then a static site in web/dist
npm run check           # svelte-check, which fails on warnings; plain tsc does not work with this setup
npm test                # browser tests in Chromium and Firefox, about 2.5 minutes
BROWSERS=chromium npx vitest run tests/ui.test.ts -t "fit without scrolling"   # one browser, file, and test
npm run bench           # timings, and a check that WebAssembly gives the same pixels as native code
```

The browser tests need `npx playwright install chromium firefox` once. Do not run test files or browsers in parallel: some tests measure time.

`web/src/wasm`, `web/public/license.txt`, and `web/public/notices.txt` are generated and ignored by git.

Every push to `main` publishes to GitHub Pages (`.github/workflows/pages.yml`). It runs the engine tests and `npm run check`, but not the browser tests, so run those before pushing.

## Architecture

```
ui (Svelte) -> session (TypeScript, no DOM rendering) -> worker -> grainwright-wasm -> grainwright-core
```

- **`crates/grainwright-core`** holds all image logic and has no browser dependencies. A `Recipe` contains every processing setting. Output depends only on the source, recipe, and frame position. `Engine` (`engine.rs`) caches the result of each stage, restarts from the first one a change affects, and works in small steps so that a newer request can interrupt it. How a render is sliced must never change its pixels.
- **`crates/grainwright-wasm`** is a thin binding layer without image logic.
- **`web/src/worker`** runs the engine. `protocol.ts` defines the messages and mirrors the Rust recipe types by hand, so change both together.
- **`web/src/session`** owns the document: undo history, original files, import, batches, and export. `EngineClient` renders the image on screen, and the newest request wins. `WorkerPool` handles batch frames and exports.
- **`web/src/ui`** changes the document only through `Session` methods, such as `preview` and `commit` during a drag and `apply` for a single change. `app.svelte.ts` is the store that connects the session to the components.

Rust alone decides which settings are valid. The session gets validation, defaults, and built-in matrices from the engine (`session/core.ts`); do not repeat those rules in TypeScript.

## Constraints

- Dithering, resizing, and adjustments must match upstream (`dither` and `didder`) pixel for pixel, apart from the differences listed in SPEC.md section 7. The reference images in `crates/grainwright-core/tests/fixtures/didder` come from `tools/fixtures/generate.sh`, which needs Go. Do not edit them to make a test pass.
- Native and WebAssembly output must be identical. Standard math functions such as `cbrt` can round differently, which is why `standout.rs` has its own.
- didder is GPL-3.0 only, so do not copy or translate its code; implement its behavior from SPEC.md. Code ported from `dither` is MPL-2.0 and keeps its file header. Every source file starts with an SPDX line, and ported code is listed in `THIRD_PARTY.md`.
- The `wasm-bindgen` version must match in `crates/grainwright-wasm/Cargo.toml` and `tools/build-wasm.sh`.
- After loading, the app may make no network requests except for an image URL the user enters. Fonts and scripts are never loaded from other origins.
- The site shares its origin with other GitHub Pages projects. Prefix browser storage keys with `grainwright-`, and keep asset paths relative.
- With a mouse, the default settings panel must fit in a 1440x760 window without scrolling (tested). With touch, controls are at least 44 px high.
