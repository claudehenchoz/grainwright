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

## imaging

<https://github.com/disintegration/imaging>, MIT

`crates/grainwright-core/src/adjust.rs` is ported from it.

```text
The MIT License (MIT)

Copyright (c) 2012 Grigory Dryapak

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## quantize

<https://github.com/joshdk/quantize>, MIT

`crates/grainwright-core/src/quantize.rs` is ported from it.

```text
The MIT License (MIT)

Copyright 2017 Josh Komoroske

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all 
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## Geist fonts

<https://github.com/vercel/geist-font>, SIL Open Font License 1.1

`web/src/ui/fonts` contains the fonts, unchanged, and their license.

## Geist UI icons

<https://github.com/geist-org/icons>, MIT

`web/src/ui/icons.ts` contains the shapes of some of its icons.

```text
MIT License

Copyright (c) 2020 Geist UI.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Other packages in the app

The app also contains Svelte and the Rust packages in `Cargo.lock`, under MIT, Apache-2.0, and similar licenses. `npm run notices` in `web` collects their license texts into `notices.txt`, which the About dialog links to. `npm run build` does this too.
