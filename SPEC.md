# Grainwright specification (engine and session)

Status: draft 4, 2026-12-28. Milestones 1 to 7 are done, except for the screen reader and Safari checks.

This document covers everything below the visual interface: image import, the processing pipeline, dithering, undo history, scheduling, and export. Layout, controls, and visual design are in [DESIGN.md](DESIGN.md). Section 10 defines the API that the UI is built on.

## 1. Scope

### In v1

- Every dithering method in didder: random noise, Bayer, ordered matrices, and error diffusion, including custom matrices.
- didder's surrounding operations: resize, grayscale, saturation, contrast, brightness, fixed and automatic palettes, recolor, strength, serpentine, and integer upscale.
- Images from files, the clipboard, or URLs.
- Single mode for one image, and a batch mode that the user turns on deliberately: tune the settings on one selected frame, then apply them to all.
- Undo and redo with no entry limit.
- PNG, static GIF, and animated GIF export. A batch can be exported as separate files or as one animation.
- All image processing on the user's device. There is no backend.

### Not in v1

- Different settings for individual frames of a batch. A batch has one recipe.
- Saving images or history across page reloads. Everything is held in memory and is gone when the page closes.
- Multithreaded WebAssembly (section 8.4).
- ICC color management. As in didder, embedded profiles are ignored and pixels are treated as sRGB. Wide-gamut photos will look slightly desaturated.

### Reference sources

"Upstream" means these commits:

| Project | Commit | Used for | License |
|---|---|---|---|
| [makew0rld/didder](https://github.com/makew0rld/didder) | `408a18a` | Pipeline order, options, validation | GPL-3.0 |
| [makew0rld/dither](https://github.com/makew0rld/dither) | `6055917` | Algorithms, matrices, test images | MPL-2.0 |
| [disintegration/imaging](https://github.com/disintegration/imaging) | v1.6.2 | Resize and adjustments | MIT |

didder's `go.mod` pins dither v2.4.0, which is older than the commit above. The fixture generator (section 11) must record the versions it actually used.

**Licensing.** Grainwright is licensed GPL-3.0-or-later.

- `dither` is MPL-2.0 and does not carry the "Incompatible With Secondary Licenses" notice, so ported code may be combined with GPL code. Files containing ported code or matrix tables keep an MPL-2.0 notice; the project as a whole is distributed under GPL-3.0-or-later.
- didder states only "GPL v3.0", without "or later". Do not copy or translate its code, because that could limit the combined work to GPLv3 only. Implement its behavior from this spec.
- Keep the MIT notices for anything ported from `imaging`.
- Add a `LICENSE` file, SPDX headers, and a third-party notices file. The published site must link to its source code and include the notices.

## 2. Architecture

```
Main thread                    Web Workers (1, or a pool in batch mode)
+--------------------+         +---------------------------+
| UI (DESIGN.md)     |         | grainwright-wasm          |
| Session            | <-----> |   grainwright-core (Rust) |
|  history, sources, |         |   decode, pipeline,       |
|  import, scheduling|         |   encode                  |
+--------------------+         +---------------------------+
```

| Path | Contents |
|---|---|
| `crates/grainwright-core` | Pure Rust, with no browser dependencies. Testable with native `cargo test`. |
| `crates/grainwright-wasm` | Thin `wasm-bindgen` layer. No image logic. |
| `web/src/session` | Headless TypeScript: history, sources, import, scheduling. No DOM rendering. |
| `web/src/worker` | Worker entry point and message handling. |
| `web/src/ui` | The interface, as defined in DESIGN.md. |

- Target `wasm32-unknown-unknown` with `simd128` enabled. Build with `tools/build-wasm.sh`, which uses `cargo`, the `wasm-bindgen` CLI, and `wasm-opt`. Enable only WebAssembly features that all supported browsers have.
- The output is a static site that works on any static host, with no special response headers.
- Support the current and previous major versions of Chrome, Edge, Firefox, and Safari.

## 3. Data model

A **recipe** holds all processing settings. A **document** is either one image with a recipe, or a batch of frames sharing a recipe. Rendering is a pure function of the source, recipe, and frame position: the same inputs always produce the same pixels.

```ts
type Document =
  | { mode: "single"; source: SourceRef | null; recipe: Recipe }
  | { mode: "batch"; frames: Frame[];                       // at least 1, in output order
      recipe: Recipe;                                       // draft, shown on the selected frame
      applied: Recipe | null };                             // used for the whole batch

type Frame = { id: string; source: SourceRef };             // id is unique within the session
type SourceRef = {
  id: string;                    // hash of the original file
  name: string;                  // original file name, or a generated one
  animationFrame: number;        // 0 unless taken from an animated GIF
  delayCs: number | null;        // original delay in 1/100 s, for animated GIF frames
  applyExif: boolean;            // defaults to true
};

type Recipe = {
  version: 1;
  resize: { width: number | null; height: number | null };  // both null: original size
  grayscale: boolean;
  saturation: number;   // -100..100
  contrast: number;     // -100..100
  brightness: number;   // -100..100
  palette:
    | { kind: "fixed"; colors: RGB[] }                      // 2..256 colors
    | { kind: "auto"; count: 2|4|8|16|32|64|128|256 };
  recolor: RGBA[] | null;                                   // same length as the palette
  method: Method;
  strength: number;     // -1..1 in normal use; any finite value is valid
  upscale: number;      // integer >= 1, applied on export
};

type RGB = [number, number, number];                        // integers 0..255, sRGB
type RGBA = [number, number, number, number];               // not premultiplied

type Method =
  | { kind: "random"; seed: number;                         // u32, always present
      varyPerFrame: boolean;                                // batch only; defaults to true
      range: { mode: "uniform"; min: number; max: number }
           | { mode: "rgb"; r: [number, number]; g: [number, number]; b: [number, number] } }
  | { kind: "bayer"; x: number; y: number }
  | { kind: "ordered"; matrix: OrderedId | { matrix: number[][]; max: number } }
  | { kind: "diffusion"; matrix: DiffusionId | number[][]; serpentine: boolean };
```

**Default recipe:** no resize or adjustments, palette black and white, no recolor, `FloydSteinberg` with serpentine on, strength 1, upscale 1.

**Validation** happens in Rust, which is the only authority. Errors are structured as `{ code, field, message }`. An invalid recipe never replaces the last valid render or enters history.

- Changing the palette length while recolor is set must update both in one action. A mismatch is an error.
- Random ranges are fractions of the full channel range and may be any finite numbers.
- Unknown recipe versions are rejected.

## 4. Import

### 4.1 Sources

| Input | Behavior |
|---|---|
| File picker or drop | Takes one or more `File`s. |
| Paste | Use the first `image/*` item. Otherwise, if the text is an `http(s)` or `data:image/` URL, import it as a URL. |
| URL | Fetch directly from the browser with `mode: "cors"`, `credentials: "omit"`, and `referrerPolicy: "no-referrer"`. |

**URL limits.** Many servers do not allow cross-origin reads, so some URLs will fail. Grainwright does not use a proxy, because that would send the user's data to a third party. Browsers do not reveal whether a failed fetch was caused by CORS or the network, so the error must cover both and suggest downloading the image or copying and pasting it. HTTP error responses are reported separately with their status.

After the app has loaded, a URL the user supplies is the only network request it may make. No analytics, fonts, or scripts come from other origins.

### 4.2 Decoding

- Decode PNG, JPEG, GIF, BMP, TIFF, and WebP in Rust. Detect the format from the bytes, not the file name or MIME type.
- For other formats, such as AVIF and HEIC, fall back to the browser's decoder if it has one. Canvas readback can alter semi-transparent pixels, and some privacy settings add noise, so this is a fallback only.
- Use the first frame of animated images, except when adding animated GIFs to a batch (section 9.2). Reject SVG.
- Apply EXIF orientation when `applyExif` is true.
- Convert everything to 8-bit, non-premultiplied sRGB RGBA. didder keeps extra precision for some JPEG and 16-bit inputs, so output for those may differ slightly.
- Reject images over 64 megapixels or 32,767 pixels on a side. Check the header before allocating memory. Apply the same limits to resize output.

### 4.3 Effect on the document

**Single mode.** Opening an image is one undoable action. It sets the new source, resets `resize`, and keeps the rest of the recipe. If several files are given, the first readable image is opened and the result returns the others, so they can be passed to `startBatch`. If the image is an animated GIF, the result reports its frame count. The UI can use either to offer batch mode, but **opening files never starts a batch by itself**.

**Batch mode.** Opening images adds them to the end of the batch as one undoable action and leaves the recipe unchanged. Unreadable files are skipped and reported by name; the rest are added.

An import in which nothing can be read leaves the document unchanged. In single mode, starting a second import abandons an unfinished one. In batch mode, imports are queued.

Pasted images are named `pasted-1`, `pasted-2`, and so on. URL images use the last part of the URL path, or `image` if there is none.

## 5. Pipeline

Stages run in this order, which matches didder:

1. Resize
2. Grayscale
3. Saturation
4. Contrast
5. Brightness
6. Resolve the palette
7. Dither to a buffer of palette indices
8. Apply recolor and alpha
9. Upscale (export only)

Stages 1 to 5 work on 8-bit sRGB values and never change alpha except in resize. Skip any stage whose setting is neutral. `clamp8(x)` means: add 0.5, truncate, and limit to 0..255.

### 5.1 Resize

Port `imaging.Resize` with its `Box` filter: horizontal pass, then vertical, with 8-bit rounding between them and colors weighted by alpha. If one dimension is null, compute it as `max(1, floor(other * ratio + 0.5))`.

### 5.2 Grayscale

`Y = trunc(0.299 R + 0.587 G + 0.114 B + 0.5)`

This stage runs if any of these is true:

- `recipe.grayscale` is on.
- Saturation is -100. The saturation stage is then skipped.
- The palette is fixed and every color in it is gray. Recolor does not affect this check.

### 5.3 Adjustments

- **Saturation:** convert to HSL, set `S = min(1, S * (1 + saturation/100))`, and convert back, as in `imaging.AdjustSaturation`.
- **Contrast:** use a 256-entry table. With `v = 1 + contrast/100`:
  - `v <= 1`: `clamp8((0.5 + (i/255 - 0.5) * v) * 255)`
  - `1 < v < 2`: the same, with `1/(2 - v)` in place of `v`
  - `v = 2`: 0 when `i < 128`, otherwise 255
- **Brightness:** `clamp8(i + 255 * brightness/100)`

### 5.4 Automatic palette

The colors that stand out most in the output of stage 5, exactly `count` of them. didder uses median cut, which averages large groups of pixels. With few colors, that gives dull palettes with little contrast, and dithering cannot mix a color that lies outside the palette.

1. Leave out fully transparent pixels. If the image has no more than `count` different colors, use exactly those.
2. Group the rest into 32x32x32 boxes. Each candidate is the average of a filled box and its direct neighbors. Leave out candidates that fewer than 1 in 2,000 pixels belong to, so that noise is not picked.
3. Pick the darkest and the lightest candidate, by Oklab lightness.
4. Repeatedly pick the candidate whose closest picked color is farthest away in Oklab.
5. If there are too few candidates, continue with the averages of all filled boxes, and then with every color in the image.
6. Sort the palette from dark to light. If it is still too short, repeat the last color, so that recolor positions stay valid.

With 2 colors, this gives the darkest and lightest tones, which are often close to black and white.

The resolved palette is reported with each render but is not stored in the recipe. The UI can offer to convert it to a fixed palette.

In a batch, each frame gets its own automatic palette, as in didder. This can make animations flicker. Converting the selected frame's palette to a fixed one makes every frame use the same colors.

### 5.5 Recolor, alpha, and upscale

- Each pixel's index selects from the recolor palette if set, otherwise from the dither palette.
- Output alpha is `round(sourceAlpha * colorAlpha / 255)`. Pixels with alpha 0 are written as `0,0,0,0`.
- Upscale repeats each pixel `n` times in both directions.

## 6. Dithering

### 6.1 Shared rules

All dithering math uses 16-bit linear RGB.

- **Linearize** with `c = v/255`: use `c/12.92` if `c <= 0.04045`, otherwise `((c + 0.055)/1.055)^2.4`. Scale by 65535 and round ties to even. Use a 256-entry table.
- **`roundClamp(f32)`** limits to 0..65535 and rounds ties to even.
- **Closest color** uses integers only. For each channel, `sq(a,b) = (a - b)^2 >> 2`. The distance is:

  `1063*sq(R)/5000 + 447*sq(G)/625 + 361*sq(B)/5000`

  Each division truncates separately, using 64-bit intermediates. The first color with the lowest distance wins.
- Use `f32` where upstream uses `float32`, keep the same operation order, and do not use fused multiply-add.
- Optimizations, including SIMD, must produce identical output.

### 6.2 Random noise

For each channel: `roundClamp(value + 65535 * (u * (max - min) + min))`, with `u` in [0, 1).

- **Uniform range, grayscale stage active:** convert to linear gray with `(13933 R + 46871 G + 4732 B + 32768) >> 16`, then use one random value for all three channels.
- **Uniform range, otherwise:** apply the same range to each channel, with separate random values.
- **RGB ranges:** always use separate values and ranges per channel.

Random values depend only on the seed and position, so the output is the same however work is divided:

```
key = (y << 34) | (x << 2) | channel              // u64; channel 0..2, gray uses 0
z   = seed + 0x9E3779B97F4A7C15 * (key + 1)       // wrapping
z   = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9
z   = (z ^ (z >> 27)) * 0x94D049BB133111EB
z   =  z ^ (z >> 31)
u   = (z >> 40) as f32 / 16777216.0
```

In a batch with `varyPerFrame` on, `seed` is replaced by `(seed + frame index) mod 2^32`, so an animation's noise changes from frame to frame as in didder. With it off, the noise stays still. Reordering frames therefore changes their noise.

The same seed does **not** reproduce didder's noise pattern, which depends on Go's generator. Strength has no effect on this method.

### 6.3 Ordered dithering (Bayer and matrices)

For each matrix cell, precompute in `f32`:

`offset = 65535 * strength * ((cell + 1)/max - 0.50000006)`

Add `matrix[y mod height][x mod width]` to all three channels, apply `roundClamp`, and find the closest color. The constant 0.50000006 is deliberate: it stops pure black from being dithered.

**Bayer.** `max = x * y`. Each dimension must be a power of two from 1 to 256, but not 1x1. The sizes 3x3, 5x3, and 3x5 (x by y) are also allowed and use upstream's fixed tables. Port upstream's `bayerMatrix` for the rest, including non-square sizes. The 256 limit is ours.

Upstream's 3x5 table contains the value 16 with `max` 15. Keep it as is.

**Built-in matrices**, from upstream's `ordered_ditherers.go`:

`ClusteredDot4x4`, `ClusteredDotDiagonal8x8`, `Vertical5x3`, `Horizontal3x5`, `ClusteredDotDiagonal6x6`, `ClusteredDotDiagonal8x8_2`, `ClusteredDotDiagonal16x16`, `ClusteredDot6x6`, `ClusteredDotSpiral5x5`, `ClusteredDotHorizontalLine`, `ClusteredDotVerticalLine`, `ClusteredDot8x8`, `ClusteredDot6x6_2`, `ClusteredDot6x6_3`, `ClusteredDotDiagonal8x8_3`

**Custom matrices** use didder's JSON: `{"matrix": [[...]], "max": n}`. They must be rectangular, non-empty, and at most 256x256, with non-negative integer cells and `max >= 1`.

### 6.4 Error diffusion

**Built-in matrices**, from upstream's `error_diffusers.go`:

`Simple2D`, `FloydSteinberg`, `FalseFloydSteinberg`, `JarvisJudiceNinke`, `Atkinson`, `Stucki`, `Burkes`, `Sierra`, `TwoRowSierra`, `SierraLite`, `StevenPigeon`

Accept these aliases on input and store the main name: `Sierra3` for `Sierra`, `Sierra2` for `TwoRowSierra`, and `Sierra2_4A` for `SierraLite`.

**Custom matrices** are 2D JSON arrays of finite numbers, rectangular, non-empty, and at most 32x32. Negative values are allowed.

**Algorithm:**

1. Multiply each matrix entry by `strength`, unless strength is exactly 1.
2. The current pixel's column is one before the first non-zero entry in the top row. If that row is all zeros, it is `floor(width/2)`.
3. Visit rows from top to bottom. With serpentine on, **even rows, including the first, run right to left** with the matrix mirrored. Other rows run left to right.
4. For each pixel, find the closest color and compute the error per channel in linear RGB. For each non-zero entry whose target is inside the image, store `roundClamp(target + error * entry)`.

Values are rounded and clamped every time error is added, not once at the end. This affects the result. Only as many rows as the matrix is tall need to be held in memory.

Transparent pixels take part in diffusion using their stored RGB, as upstream does.

### 6.5 Name matching and color input

- Matrix names are case-insensitive, and hyphens match underscores.
- Palettes can be entered as text separated by spaces. Try each entry in this order: `r,g,b`; `r,g,b,a` (recolor only); six-digit hex with or without `#`; an integer 0..255 as gray; an SVG 1.1 color name. We also accept `#rgb`.

## 7. Intentional differences from didder

These come from reading upstream's source. The rows marked * were also confirmed by running didder at the pinned commit.

| Case | didder | Grainwright |
|---|---|---|
| Strength 0 | Treated as 100% | No dithering, only closest-color matching |
| Recolor on a transparent image * | Replaces the image's alpha | Combines both alphas |
| Recolor on semi-transparent pixels * | Rounding can prevent a match, giving the first recolor entry | Uses the index, so it is always correct |
| Grayscale file with a color palette * | PNG output stays gray | Outputs the palette's colors |
| `Sierra2` * | Documented, but missing from the lookup table | Accepted |
| Automatic palette | Median cut | Colors that stand out (section 5.4) |
| Automatic palette with transparency | Transparent pixels count as black | Fully transparent pixels are ignored |
| Palette size | No limit for PNG | 256 colors |
| Upscaled animation without recolor * | Fails with an error | Works |
| Animated GIF input | First frame only | Can be expanded into batch frames |
| Unreadable file in a batch | Stops at that file | Skipped and reported when added |
| Random seed | Go's generator, single-threaded | Position-based, same result with any chunking |

## 8. Session

### 8.1 History

- History is a list of immutable documents and a cursor. It stores settings, never rendered pixels.
- There is no limit on entries. Entries share unchanged objects.
- A new action after an undo discards the redo entries.
- Opening an image, changing any recipe field, applying a preset, and re-rolling a seed are all actions. So are the batch actions in section 9. Zoom, pan, frame selection, export, and other view state are not.
- A change that produces an identical document adds no entry.

**Continuous input.** A slider drag must update the image live but create one history entry. `preview()` renders without recording, `commit()` records the current state once, and `cancelPreview()` returns to the last recorded state. Several previews add up until then. Calling undo during a preview cancels the preview. Redo cancels it and then redoes. Opening an image ends a preview and includes it in the new entry.

**Sources.** Each opened image is kept as its original encoded `Blob`, identified by a SHA-256 of its bytes, so opening the same image twice stores it once. (Browsers offer SHA-256 only on HTTPS and localhost. On plain HTTP, each opening is stored separately.) A source is released when no history entry refers to it. Undoing past an image change decodes the earlier image again.

"No limit" therefore means no artificial cap; browser memory is still finite. If storing a new source fails, report it and leave history intact. Never drop old entries silently.

### 8.2 Rendering

- Every recipe change starts a render of the whole current image (in a batch, the selected frame) at its real output size. Previews are never dithered at reduced resolution, because that would show a different pattern.
- The newest request wins. The worker runs dithering in slices of about 8 ms and checks for newer requests between them. Results from superseded renders are discarded.
- Finished rows are sent as they become available, so large images appear from the top down. Rows are adjusted shortly before they are dithered, so that the first ones appear soon.
- **During a drag**, a render may run for up to 400 ms before a newer preview replaces it. Otherwise a fast drag would restart rendering forever and show nothing. Recording the change, undoing it, or changing the output size replaces the render at once. On the laptop in section 8.4, a 1920x1080 image with 4 colors is redrawn completely 3 to 4 times per second during a drag. At 12 megapixels, only the top part follows the drag.
- The last completed image stays visible until new rows arrive.
- Resizing, and each of the two steps of an automatic palette, run in one piece. At 12 megapixels they take about 230 ms and up to 60 ms in native code, so a newer request may wait that long. Every other stage can be interrupted.
- Requests are numbered. The worker drops renders that have been replaced, and `EngineClient` on the main thread drops messages about them that were already on their way.
- A render whose recipe is not valid reports an error and draws nothing. The render before it has already been stopped, so the session must request the last valid recipe again.
- An export waits for the current render, unless a newer one replaces that. Later renders wait for the export.

### 8.3 Stage cache

The engine (`Engine` in `grainwright-core`) keeps the latest result of each stage and restarts from the first one affected:

| Change | Restart from |
|---|---|
| Source or EXIF setting | Decode |
| Resize | Stage 1 |
| Grayscale, saturation, contrast, brightness | Stage 2 |
| Palette | Stage 6, or stage 2 if the grayscale decision changed |
| Method, matrix, seed, strength, serpentine | Stage 7 |
| Recolor | Stage 8 |
| Upscale | No render |

### 8.4 Performance

Measured on 2026-12-28 on a laptop with an Intel Core i7-1065G7, using `npm run bench`. Each value is the median in Chromium 161 / Firefox 162, for one thread, from the settings to a copy of the finished pixels. Adjustments, decoding, and drawing are not included. Repeat runs varied by up to about 50%.

| Image | Palette | Bayer 8x8 | Floyd-Steinberg |
|---|---|---|---|
| 1920x1080 | Black and white | 37 / 33 ms | 42 / 65 ms |
| 1920x1080 | 16 colors | 186 / 185 ms | 278 / 274 ms |
| 12 megapixels | Black and white | 184 / 186 ms | 307 / 298 ms |
| 12 megapixels | 16 colors | 895 / 888 ms | 1701 / 1742 ms |

Safari's engine has not been measured yet.

**Targets.** On this laptop, black and white at 1920x1080 should finish within 70 ms, and 16 colors within 300 ms. Later milestones must not make any case in the table clearly slower.

**Other changes** at 1920x1080 with 4 colors and Bayer 8x8, from the settings to the finished pixels, in Chromium / Firefox. Every change except recolor includes dithering again, which takes 122 / 134 ms alone.

| Change | Time |
|---|---|
| Saturation | 261 / 196 ms |
| Contrast | 153 / 139 ms |
| Saturation, with an automatic palette of 16 | 387 / 366 ms |
| Recolor | 20 / 17 ms |

Writing a PNG or GIF takes 34 to 67 ms, and opening a PNG or JPEG under 40 ms.

**Response to edits.** When an edit replaces a 12 megapixel render that takes over a second, its first rows arrive after about 15 ms.

**Download.** The engine is about 550 KB compressed, up from 26 KB before the file readers were added. The JPEG reader is the largest part. Building the readers for size saves only 5%.

Large color images cannot be redrawn completely during a slider drag. This is why section 8.2 requires that finished rows appear at once and that newer requests interrupt older ones.

The main thread must never be blocked for more than 16 ms by session code.

WebAssembly threads would require cross-origin isolation headers, which rules out some static hosts, and would not speed up error diffusion. Revisit only if color images prove too slow in real use.

## 9. Batch mode

### 9.1 Workflow

1. The user explicitly starts a batch. The open image, if any, becomes the first frame and its settings become the draft recipe.
2. The user adds, removes, and reorders frames.
3. The user selects any frame and adjusts the settings. Only that frame is re-rendered, with the same live preview as in single mode.
4. The user applies the settings. The draft becomes the batch's applied recipe and all other frames are rendered with it in the background.
5. The user exports the batch as separate files or as an animated GIF.

The whole recipe is applied, not only the dithering method, so all frames get the same adjustments, palette, and scaling.

### 9.2 Rules

- **Starting and leaving a batch are always explicit** and undoable. Starting needs at least one image, already open or supplied with the request. Leaving keeps the selected frame and the draft recipe, and discards the other frames from the document.
- The selected frame always shows the draft, whichever frame that is. This lets the user check the settings on several frames before applying them. Other frames are considered to have the applied recipe, or none if nothing has been applied yet.
- Changing the draft after applying does not affect other frames until the user applies again. `needsApply` is true whenever the draft differs from the applied recipe.
- Frames added after applying use the applied recipe.
- Applying, adding, removing, and reordering are one undoable action each. Undoing an apply restores the previous applied recipe. Each of them also records an active preview.
- The last frame cannot be removed; leave the batch instead. If the selected frame disappears, including through undo, select the nearest remaining one. Moving several frames puts them next to each other.
- **Resize** uses the recipe's width and height for every frame. If only one is set, each frame keeps its own aspect ratio.
- **Animated GIFs:** adding one to a batch expands it into its frames, fully composited and with their original delays. Starting a batch from an open animated GIF does the same. All frames share one stored file. A frame that is kept when leaving a batch stays a single frame if a batch is started again.

### 9.3 Background rendering

- The selected frame has a worker of its own, so nothing in the background delays it. Everything else uses a pool of up to `min(4, hardwareConcurrency - 1)` workers, and at least 1: reading files, applying, thumbnails, and writing files. Each works on whole frames and needs no shared memory. Exports and thumbnails go before background rendering. An animated GIF is written by one more worker.
- The frames of a GIF build on each other. Each worker therefore keeps its place in the file and continues from there, instead of starting over for every frame.
- Limit how many frames are in progress so that decoded images do not exceed about 1 GB in total. Large frames may have to run one at a time. Engine memory never shrinks, so replace a pool worker that has grown beyond 256 MB.
- Keep finished results as palette indices, in a cache of up to 512 MB that drops the least recently used first. Dropped frames are rendered again when needed.
- Applying again, or undoing, cancels work that is no longer needed.
- If a frame fails, report it and continue with the others. If it crashes a worker, try it once more in a new one. Applying again tries failed frames again, even if the settings are the same.

With 8 frames of 1920x1080 and 4 colors on the laptop in section 8.4, applying takes about 0.5 seconds with 4 workers and 1.4 seconds with one. Writing a ZIP takes under 0.1 seconds, and an animated GIF about 0.5 seconds. With 1,000 frames, an edit takes up to 10 ms on the main thread.

## 10. API for the UI

```ts
function createSession(): Promise<Session>;   // loads the engine first

interface Session {
  readonly core: Core;                      // the parts that answer at once, see below

  // Import
  openFiles(files: File[]): Promise<OpenResult>;
  openUrl(url: string): Promise<OpenResult>;
  openPaste(data: DataTransfer): Promise<OpenResult>;

  // Batch
  startBatch(files?: File[]): Promise<OpenResult>;  // added after the open image
  leaveBatch(): void;
  selectFrame(id: string): void;            // not recorded in history
  removeFrames(ids: string[]): void;
  moveFrames(ids: string[], toIndex: number): void;
  applyToBatch(): void;
  renderFrame(id: string): Promise<ImageData>;      // with the applied recipe

  // Views that are not part of the document
  renderSource(frameId?: string): Promise<ImageData>;     // after resize, before adjustments
  // The source, not dithered, and never enlarged.
  renderThumbnail(frameId: string, maxSize: number, signal?: AbortSignal): Promise<ImageData>;
  renderRamp(options: RampOptions): Promise<ImageData>;   // tone strip

  // Edit
  // Invalid settings are returned as an error and change nothing.
  preview(patch: Partial<Recipe>): AppError | null;
  commit(): void;
  cancelPreview(): void;
  apply(patch: Partial<Recipe>): AppError | null;   // preview and commit in one step
  setApplyExif(on: boolean): void;          // all frames when in a batch

  // History
  undo(): void;
  redo(): void;

  // Output
  export(options: ExportOptions): Promise<Blob>;            // image shown
  exportBatch(options: BatchExportOptions): Promise<Blob>;  // ZIP or animated GIF
  cancelExport(): void;

  // Observe
  readonly state: SessionState;
  subscribe(listener: (event: SessionEvent) => void): () => void;
  dispose(): void;
}

type Core = {
  defaultRecipe: Recipe;
  matrices: BuiltInMatrices;                // every built-in matrix with its values
  parsePalette(text: string, allowAlpha: boolean): RGBA[];   // throws an AppError
  parseMatrix(kind: "ordered" | "diffusion", json: string);  // throws an AppError
  checkRecipe(recipe: Recipe, size: { width: number; height: number });
  frameDelay(fps: number): number;          // what a GIF really uses, in 1/100 s
};

// Left-to-right black-to-white ramp, linear in sRGB values, sent through stages 7 and 8.
type RampOptions = {
  width: number; height: number;
  palette: RGB[]; recolor: RGBA[] | null;
  method: Method; strength: number;
};

type OpenResult = {
  opened: number;                           // images or frames added; all frames of a new batch
  notOpened: File[];                        // extra files ignored in single mode
  animationFrames: number;                  // frames in the opened GIF; otherwise 1
  failed: { name: string; error: AppError }[];
};

type SessionState = {
  document: Document;                       // includes any active preview
  canUndo: boolean;
  canRedo: boolean;
  selectedFrameId: string | null;           // batch mode only
  needsApply: boolean;                      // batch mode only; otherwise false
  frameStatus: Record<string, "unapplied" | "queued" | "done" | "error">;
  frameErrors: Record<string, AppError>;    // why frames failed
  sourceSize: { width: number; height: number } | null;
  outputSize: { width: number; height: number } | null;   // before upscale
  resolvedPalette: RGB[] | null;
  grayscaleActive: boolean;                 // true if forced by a gray palette
  status: "empty" | "loading" | "rendering" | "ready" | "error";
  error: AppError | null;
};

type SessionEvent =
  | { type: "state"; state: SessionState }
  | { type: "rows"; renderId: number; y: number; rows: ImageData }
  | { type: "rendered"; renderId: number; durationMs: number }
  | { type: "frameRendered"; frameId: string }
  | { type: "progress"; task: "import" | "apply" | "export"; done: number; total: number };

type ExportOptions =
  | { format: "png"; compression: "default" | "none" | "fast" | "best" }
  | { format: "gif" };

type BatchExportOptions =
  | { output: "files"; image: ExportOptions }
  | { output: "animation";
      timing: { fps: number } | "source";   // "source" needs an original delay on every frame
      plays: number };                      // 0 repeats forever; n plays n times

type AppError = {
  code: ErrorCode; field?: string; message: string;
  frames?: string[];                        // the frames that a batch export failed on
};

type ErrorCode =
  | "unsupported_format" | "decode_failed" | "image_too_large"
  | "fetch_blocked" | "fetch_http_error" | "no_image_in_paste"
  | "invalid_recipe" | "invalid_matrix" | "invalid_color"
  | "batch_not_applied" | "frame_size_mismatch" | "missing_frame_delay"
  | "export_too_large" | "cancelled"
  | "gif_palette_full" | "out_of_memory" | "engine_crashed";
```

`sourceSize`, `outputSize`, `resolvedPalette`, and `grayscaleActive` describe the selected frame in a batch. Calling a batch method in single mode, or `startBatch` in batch mode, is a programming error and throws, as does an unknown frame ID or removing the last frame. A batch import that is still running when the user leaves the batch is rejected with `cancelled`. A patch replaces whole top-level fields; nested objects are not merged. Edits made before an image is open are recorded normally and apply once one is opened. An import that is replaced by a newer one is rejected with `cancelled`, and so are cancelled exports. Files that cannot be read do not reject; they are listed in `failed`.

The engine is compiled once and shared between the workers and the main thread. The main thread uses it only for short checks, such as whether a recipe is valid, which takes about 3 ms per edit.

If the worker crashes, the session restarts it, reloads the current source, and renders again. History is unaffected. A second crash on the same document reports `engine_crashed` instead of retrying. Changing the document, such as by undoing, tries again. If the engine crashes while a new file is being opened, only that file fails.

### Export rules

- Export uses committed settings at full size and applies `upscale`. The section 4.2 limits also apply to the upscaled size.
- **PNG** is indexed, at the smallest bit depth that fits, when every source pixel is fully opaque or fully transparent and there is room for a transparent entry if needed. Otherwise it is RGBA. Recolor alpha is allowed in indexed files.
- **GIF** supports only on/off transparency. Final alpha below 128 becomes transparent. If transparency is needed and all 256 entries are used, fail with `gif_palette_full`.
- Do not copy metadata from the source, including EXIF and location data.

**Batch export**

- Every frame uses the applied recipe. If `needsApply` is true, which includes an active preview, fail with `batch_not_applied`, so that nobody exports settings that they did not mean to use.
- Frames are rendered, encoded, and released one at a time where possible. The user can cancel. If any frame fails, the export fails and names it; no partial file is produced.
- **Files** are returned as an uncompressed ZIP in frame order. Each file keeps its original base name with the new extension. Frames from an animated GIF add a frame number, such as `cat-001.png`. Replace path separators, control characters, and other characters that some systems do not allow with `_`, and add ` (2)`, ` (3)`, and so on to duplicates, ignoring case. Fail with `export_too_large` above 65,535 files or 4 GB.
- **Animations** need every output frame to be the same size. Otherwise fail with `frame_size_mismatch` and list the frames that differ from the first, before rendering any. Never crop or stretch silently.
- **Frame delay** is `max(1, round(100/fps))` hundredths of a second, as in didder. `fps` must be positive. GIF cannot represent every rate, and many viewers slow down delays below 2, so the UI should show the actual rate.
- **Repeats:** write a loop count of 0 for endless, no loop extension for one play, and `plays - 1` for more.
- The first frame's colors become the global color table. Frames with the same colors share it, and others, such as those with automatic palettes, get their own. Clear a frame before drawing the next one if that one has transparency.

## 11. Testing

1. **Upstream test images.** Run the core against `dither`'s images in `images/input` and compare with `images/output`. Leave out the random-noise ones. Download the "peppers" photo and the images made from it instead of committing them, because its license is not stated. Some of these images are transparent, so compare RGB only where alpha is 255, and compare alpha everywhere.
2. **didder fixtures.** A script builds didder at the pinned commit and generates outputs for every built-in matrix, all special Bayer sizes and several others, serpentine on and off, strengths of -1, 0.64, and 1, each adjustment, resizing up and down, recolor, and automatic palettes. Because Grainwright picks other colors, the cases with automatic palettes use the colors in didder's output. Commit the outputs so that normal test runs do not need Go. Inputs must be opaque, 8-bit RGB PNGs. Include animated GIFs with fixed and automatic palettes, and compare their frames, delays, and loop counts.
3. **Comparison rule.** Decoded pixels must match exactly for 1 and 2, apart from the differences in section 7. File bytes do not need to match.
4. **Property tests.** Slice size never changes the output, switching recipes at any moment gives the same image as starting fresh, every output color is in the palette, the fast color search matches a plain one, and the WebAssembly build matches native output.
5. **Random noise.** Commit our own reference outputs, and check that a mid-gray image comes out close to the expected mix of black and white.
6. **History.** Random sequences of actions, undo, and redo must always return to identical documents. Include a run with 100,000 entries.
7. **Batch.** A frame rendered in a batch matches the same image rendered in single mode, except for `varyPerFrame` noise. The number of workers never changes the output. Cover undo of every batch action, export with unapplied settings, mismatched sizes, duplicate names, and a failing frame.
8. **Browser tests** in Chromium, Firefox, and WebKit: file, paste, and URL import, a blocked URL, rapid edits with cancellation, a batch from start to both kinds of export, a check that opening several files does not start a batch, and a check that no unexpected network requests occur. Run test files one after the other: together they can heat up a laptop until it slows down so much that tests fail.

## 12. Milestones

| # | Deliverable | Done when |
|---|---|---|
| 1 | Core dithering in native Rust | Upstream test images and didder matrix fixtures match |
| 2 | WebAssembly build and benchmark | Section 8.4 is measured and updated |
| 3 | Import, adjustments, automatic palettes, PNG and GIF encoding | All didder fixtures match, including animations |
| 4 | Worker, stage cache, cancellation | Rapid edits never show an outdated result |
| 5 | Session and history | Section 10 API, except batch methods, passes its tests in all three browsers |
| 6 | Batch mode: frames, apply, worker pool, ZIP and animation export | Batch tests pass in all three browsers |
| 7 | UI | DESIGN.md section 15 is met |

Milestones 1 to 6 need only a bare test page. The document type includes batch mode from the start, so milestone 6 does not have to change stored history.

## 13. Decisions

| Question | Decision |
|---|---|
| Batch and animated GIF output | Both in v1. Batch mode is started only by the user. |
| History after a page reload | Not kept. |
| License | GPL-3.0-or-later, with MPL-2.0 notices on ported files. |
