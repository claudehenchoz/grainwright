# Third-party notices

Grainwright as a whole is licensed GPL-3.0-or-later (see [LICENSE](LICENSE)). It includes work from these projects.

## dither

<https://github.com/makew0rld/dither>, MPL-2.0 (see [LICENSES/MPL-2.0.txt](LICENSES/MPL-2.0.txt))

- `color.rs`, `dither.rs`, `matrices.rs`, and `method.rs` in `crates/grainwright-core/src` are ported from it. These files are under MPL-2.0.
- `crates/grainwright-core/tests/fixtures/upstream` contains some of its test images, unchanged. They are used only by tests.
- `dice.png` in that folder is "[PNG transparency demonstration 1](https://commons.wikimedia.org/wiki/File:PNG_transparency_demonstration_1.png)" from Wikimedia Commons, by Daniel G., Ed g2s, and CyberShadow, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). The two `alpha_*.png` images are dithered versions of it, under the same license.
- The "peppers" photo is not included, because its license is not stated. The tests download it.

## didder

<https://github.com/makew0rld/didder>, GPL-3.0

No code is included. The images in `crates/grainwright-core/tests/fixtures/didder/output` were made by running it; `VERSIONS` in the same folder records how.
