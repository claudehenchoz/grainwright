# Grainwright

Grainwright dithers images in the browser: it redraws them with a limited set of colors and a pattern of dots.

**[Open Grainwright](https://claudehenchoz.github.io/grainwright/)**

Your images stay on your device. There is no server behind the app, and nothing is uploaded.

## What it does

- Opens PNG, JPEG, GIF, BMP, TIFF, and WebP images from a file, the clipboard, or a URL (if the other site allows it).
- Dithers with error diffusion (Floyd-Steinberg, Atkinson, and others), ordered matrices, Bayer matrices, or random noise. You can also enter your own matrix.
- Uses a palette you choose, or picks the 2 to 256 colors that stand out most in the image. Recolor swaps the palette for other colors after dithering.
- Resizes the image and adjusts its saturation, contrast, and brightness first.
- Exports PNG or GIF, and can enlarge each pixel by a whole number so the pattern stays sharp.
- Undoes every change, back to the first image you opened.

To treat several images the same way, start a batch. You adjust the settings on one frame, apply them to the rest, and export separate files or an animated GIF. In a batch, an animated GIF is split into its frames.

Images and undo history are kept in memory only, so they are gone when you close or reload the page.

The tests run in Chromium and Firefox. Safari has not been tested yet.

## Build it yourself

You need [Rust](https://rustup.rs) with the WebAssembly target, and Node.js 26.

```sh
rustup target add wasm32-unknown-unknown
npm ci --prefix web
npm run build:wasm --prefix web
npm run dev --prefix web
```

The first engine build also compiles `wasm-bindgen` into `.tools`, which takes a few minutes. After that, `npm run build --prefix web` writes a static site to `web/dist`.

To run the tests:

```sh
cargo test --release
cd web
npx playwright install chromium firefox
npm run check
npm test
```

The first `cargo test` downloads a few test images.

The engine is written in Rust (`crates/`), and the interface in Svelte (`web/`). [SPEC.md](SPEC.md) describes how the engine works, and [DESIGN.md](DESIGN.md) covers the interface. Every push to `main` publishes the site.

## Credits and license

Grainwright is based on [didder](https://github.com/makew0rld/didder) and [dither](https://github.com/makew0rld/dither) by makew0rld. The type is [Geist](https://vercel.com/font).

It is free software under the [GNU General Public License](LICENSE), version 3 or later. Some files are under the [Mozilla Public License 2.0](LICENSES/MPL-2.0.txt), as noted at the top of each. [THIRD_PARTY.md](THIRD_PARTY.md) lists the code it builds on.
