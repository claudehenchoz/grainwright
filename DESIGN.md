# Grainwright design

Status: draft 2, 2026-12-28. Framework, wordmark, and palette presets confirmed. Companion to [SPEC.md](SPEC.md), which defines the engine, session, and API. This document defines everything the user sees and touches. If the two disagree on behavior, SPEC.md wins.

## 1. Direction

> Reading this as: a precision image tool for artists, designers, and e-ink or retro hardware tinkerers, in a Swiss typographic style, dial ENERGY 2 / RHYTHM 2 / MOTION 1.

**What we take from Swiss design:** a strict grid, flush-left text, strong size contrast, hairline rules instead of boxes, square corners, and one red. **What we leave out:** poster-size type inside the workspace, tiny grey labels, and controls whose purpose has to be guessed. Where style and use conflict, use wins.

Four principles:

1. **The image is the loudest thing on screen.** The interface is black, white, and neutral grey, so it does not tint how the user judges color.
2. **One red element at a time.** It marks the next committing step: open, apply, or export.
3. **Numbers are first-class.** Every slider has an exact, editable value.
4. **Show the grain.** Dither methods are chosen by looking at real output, not by name alone.

**Identity motif: the tone strip.** This is a black-to-white ramp dithered by the real engine. It appears on the opening screen, above the dither controls, and beside each matrix name. It is what makes the interface recognizably Grainwright, and it tells the user something each time.

## 2. Typography

All text uses the Geist family, version 1.10.0, under the SIL Open Font License.

| Face | Used for | Reason |
|---|---|---|
| **Geist Sans** (variable) | All labels, buttons, headings, and messages | Drawn on Swiss principles and clear at small sizes |
| **Geist Mono** (variable) | Numbers, dimensions, hex values, file names, matrix JSON | Digits keep their width while a slider moves |
| **Geist Serif** (Regular) | Wordmark, opening headline, dialog titles | A sharp contrast to the sans, for moments outside the work itself |

Geist Serif is a high-contrast display face with a single weight and no italic. **Never use it below 28 px**, in controls, or for running text. Set `font-synthesis: none` so that the browser does not fake a bold or italic.

| Style | Face | Size / line height | Weight |
|---|---|---|---|
| Headline | Serif | 64 / 64 (40 / 40 on phones) | 400 |
| Title | Serif | 32 / 40 | 400 |
| Wordmark | Serif | 28 / 32 | 400 |
| Section | Sans | 20 / 24 | 600 |
| Body, labels, buttons | Sans | 14 / 20 | 400; 500 for buttons |
| Secondary | Sans | 12 / 16 | 400 |
| Value | Mono | 14 / 20 | 400 |

- Define sizes in `rem`. Use sentence case everywhere, with no widely spaced capitals.
- On touch devices, inputs use 16 px text so that iOS does not zoom the page.
- Self-host WOFF2 files, as SPEC.md does not allow other origins. Ship three files: Sans, Mono, and Serif Regular, about 190 KB in total. Preload Sans and use `font-display: swap`.
- Fall back to `system-ui`, `ui-monospace`, and `ui-serif`.

## 3. Color

The interface follows the system theme, with a System / Light / Dark setting. Both themes are complete. The setting is the only thing saved in the browser; no images, recipes, or history are stored.

| Token | Light | Dark | Use |
|---|---|---|---|
| `paper` | `#FFFFFF` | `#161616` | Panel, bars, dialogs |
| `surround` | `#E6E6E6` | `#262626` | Area around the image, filmstrip, hover |
| `ink` | `#111111` | `#F2F2F2` | Text, selected states, focus ring |
| `muted` | `#5C5C5C` | `#A8A8A8` | Secondary text |
| `control` | `#707070` | `#858585` | Input borders, slider tracks |
| `rule` | `#D0D0D0` | `#3A3A3A` | Dividers only, never the edge of a control |
| `accent` | `#D42A0C` | `#FF5A3D` | The one primary action |
| `accent-hover` | `#B3220A` | `#FF7A61` | Its hover state |
| `on-accent` | `#FFFFFF` | `#111111` | Text on red |

Calculated contrast on `paper` and `surround` is at least 4.5:1 for all text and 3:1 for control edges and the accent. The lowest text pairing is `on-accent` on `accent` in the light theme, at 5.08:1.

- Red never means "error". Errors use an icon, bold ink text, and a 2 px ink border, so they work without color vision and do not compete with the primary action.
- Selected items are inverted: `ink` background with `paper` text.

## 4. Grid, shape, and motion

- **Spacing** uses multiples of 8 px, with 4 px for tight pairs. Panel padding is 24 px.
- **The panel is compact with a mouse**, so that the default settings fit in a 760 px high window without scrolling. Controls are 28 px high, and each slider is one line: an 84 px label, the slider, reset, and a 48 px value. Width and height share a line, as do the palette source and preset, and upscale and export size.
- **With touch**, the panel is roomier, and sliders use the full width below their label.
- **Corners** are square everywhere, including slider handles.
- **Rules, not cards.** Sections are separated by a 1 px `rule` and space. Never put a bordered box inside another.
- **No shadows, blur, gradients, or glow.** Popovers and dialogs have a 1 px `ink` border.
- **Control height** outside the panel is 32 px with a mouse. With touch it is 44 px everywhere, when `pointer: coarse` matches.
- **Motion** is limited to 100 ms color changes on hover and press. Panels and dialogs appear instantly, as do image updates. With `prefers-reduced-motion`, remove the color transitions too.

## 5. Icons

Use **`@geist-ui/icons` 1.0.2** (MIT), from the community Geist UI project.

**Do not use the icons from Vercel's own Geist design system.** Vercel staff state that they are not open source and are "[only for use in Vercel-owned UIs](https://community.vercel.com/t/geist-icons-lack-clear-installation-import-and-usage-documentation/34481)". Unofficial packages that copy them, even ones labeled MIT, do not solve this.

- Copy only the shapes of the needed icons into one local file. The package itself contains React components, which we do not need. Include its MIT notice.
- Change line caps to `butt` and joins to `miter`, to match the square interface. Draw at 16 or 20 px with a 1.5 px stroke in `currentColor`.
- Pair icons with text. Icon-only buttons are allowed only for those marked * below, and each needs an accessible name and a tooltip that also appears on keyboard focus.

| Purpose | Icon | Purpose | Icon |
|---|---|---|---|
| Undo * | `cornerUpLeft` | Redo * | `cornerUpRight` |
| Open | `upload` | Export | `download` |
| Copy image | `copy` | Show original | `eye` |
| Zoom in, out * | `plus`, `minus` | Close * | `x` |
| Link width and height * | `link` | Reset to default * | `rotateCcw` |
| New random seed | `refreshCw` | Remove * | `trash2` |
| Batch | `layers` | Move frame * | `arrowLeft`, `arrowRight` |
| Expand | `chevronDown` | Warning, error | `alertTriangle` |
| Frame waiting | `clock` | Frame done | `check` |
| More actions | `moreHorizontal` | About | `info` |

## 6. Layout

### Desktop, 1100 px and wider

```
+------------------------------------------------------------------+
| Grainwright   Open  Undo Redo   portrait.jpg  1200x802     About |  56
+-----------------------------------------------+------------------+
|                                               | 1 Adjust         |
|                                               |------------------|
|                                               | 2 Palette        |
|                  image                        |------------------|
|                                               | 3 Dither         |
|                                               | [tone strip]     |
|                                               |------------------|
|                                               | 4 Output         |
|                                               |                  |
+-----------------------------------------------+------------------+
| Original   -  200%  +   Fit   100%            | [ Export image ] |  56
+-----------------------------------------------+------------------+
                                                       384 px
```

- The panel scrolls on its own. Its footer is fixed, so **the primary action is always in the same place**.
- Section numbers show the order in which settings affect the image. The palette comes before dithering because the dither uses it.
- Sections can be collapsed and start open.
- In batch mode, a 128 px filmstrip sits between the image and the bottom bar.
- The top bar also holds the theme setting, a labeled menu with System, Light, and Dark, and **Start batch**, or **Leave batch** in batch mode.

### Tablet, 768 to 1099 px

Same layout with a 320 px panel, or 352 px with a mouse. **Start batch**, theme, and About move into a "More" menu.

### Phone, below 768 px

- The image takes the top 45% of the screen and stays in view.
- Below it, four tabs show one section at a time: Adjust, Palette, Dither, Output. They scroll beneath the image.
- The primary action stays at the bottom, respecting the safe area. When the on-screen keyboard opens, the footer hides and the focused field scrolls into view.
- Undo and Redo stay in the top bar. Other actions move into "More".
- In batch mode, the filmstrip is 72 px high and sits below the image.

Nothing may scroll sideways except the filmstrip and the image itself. The layout must also work at 200% browser zoom: in windows less than 520 px high, the page scrolls as a whole, and on wide ones the image stays in view beside the settings.

## 7. Opening an image

The empty screen has no panel. From top to bottom, flush left:

1. Headline: **Open an image to dither.**
2. **Choose image** (red), then a "Paste image URL" field with an **Open URL** button.
3. "You can also drop files here or paste with Ctrl+V." Show Cmd on macOS and leave this line out on touch devices.
4. "Images are processed on this device. Nothing is uploaded."
5. A full-width tone strip, dithered live with the default settings.

Later, **Open** in the top bar opens a dialog with the same file and URL choices. Dropping and pasting work anywhere. If a text field has focus, pasted text goes into that field.

While files are dragged over the window, outline the window and show "Drop to open". In batch mode it says "Drop to add to batch".

**Several files or an animated GIF.** Open the first image as normal and show a notice above it. It stays until dismissed or another image is opened.

- "Opened portrait.jpg. 11 other files were not opened." **Start batch with all 12**
- "This GIF has 48 frames. Showing the first." **Start batch with all frames**

Nothing becomes a batch unless the user presses that button or **Start batch**.

## 8. Image area

- **Zoom levels:** 25, 50, 100, 200, 300, 400, 600, 800, and 1600%. At 100%, one image pixel covers one physical screen pixel, taking `devicePixelRatio` into account.
- **Opening zoom:** the largest whole multiple that fits. If the image does not fit at 100%, use Fit.
- **Rendering:** draw onto one canvas with the exact size of the area in screen pixels, without smoothing at 100% and above. Below 100%, smooth the image and show: "Shown at 43%. View at 100% to see the exact pattern." The last part is a button.
- **Zooming and panning:** drag or scroll to pan. Ctrl or Cmd plus scroll, or pinch, zooms at the pointer. Do not intercept zoom anywhere else on the page.
- **Transparency** is shown over a checkerboard of `paper` and `surround`, in 8 px squares that do not scale.
- **Original** is a toggle that shows the source at the same size and position, before adjustments. It turns off when any setting changes.
- **Rendering state:** keep the last image visible. If a render takes longer than 300 ms, show "Rendering" in the bottom bar. Never cover the image or show a spinner for a setting change.
- Keep large images as tiles of at most 2048 x 2048 px, because some browsers limit canvas size.

## 9. Settings panel

### Shared behavior

- **Sliders:** dragging calls `preview()`, and releasing calls `commit()`. Arrow keys change the value by 1, Shift+arrow by 10, and commit after 500 ms without a key press or when focus leaves.
- **Number fields:** Enter or leaving the field commits. Escape restores the last value. An invalid value keeps the text, leaves the image as it was, and explains the problem below the field.
- **Other controls** commit at once.
- A reset button appears beside any slider value that differs from its default. Its space is always reserved, so nothing shifts.
- Bipolar sliders have a tick at zero and fill from there.

### 1 Adjust

| Control | Type | Range | Notes |
|---|---|---|---|
| Width, Height | Two number fields with a link toggle | 1 to 32,767 | Linked by default. While linked, editing one sets the other to `null` and shows the calculated value. |
| Grayscale | Checkbox | | If a gray palette forces it, show it checked and disabled, with "On because the palette is gray". |
| Saturation | Slider | -100 to 100 | Disabled when grayscale is on, with "Saturation is not used" beside that checkbox |
| Contrast | Slider | -100 to 100 | |
| Brightness | Slider | -100 to 100 | |
| Rotate using photo data | Checkbox | | EXIF orientation. Shown only for formats that can contain it. |

In batch mode, an empty width or height reads "Auto", and a note says "Applies to every frame".

### 2 Palette

**Source** is a two-part switch: **Fixed** or **From image**.

**Fixed**

- A preset menu that shows each preset's swatches beside its name:

| Preset | Palette | Recolor |
|---|---|---|
| Black and white (default) | `000000 FFFFFF` | none |
| Four grays | `000000 555555 AAAAAA FFFFFF` | none |
| Eight primaries | `000000 FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF FFFFFF` | none |
| Pocket green | `000000 555555 AAAAAA FFFFFF` | `0F380F 306230 8BAC0F 9BBC0F` |
| Blueprint | `1E1E1E CDCDCD EDEDED FFFFFF` | `11161E 116BCD 63B3ED E1EFFF` |

- One row per color: swatch, hex value, and remove. The swatch opens the browser's color picker. Remove is disabled when two colors are left.
- **Add color**, disabled at 256, with "256 colors is the maximum".
- **Edit as text** opens a text area that accepts the formats in SPEC.md section 6.5.
- Above 16 colors, show a grid of swatches with one edit row for the selected color.

**From image**

- A "Colors" menu: 2, 4, 8, 16, 32, 64, 128, or 256. The colors that stand out most are picked, and shown from dark to light.
- The resulting swatches, read-only, with a **Keep these colors** button that turns them into a fixed palette. In a batch, add: "Each frame gets its own colors. Keep these colors to use the same ones for every frame."

**Recolor** is a checkbox. When on, a note says "Colors are swapped after dithering.", and each color row gains a second swatch, hex field, and opacity field. It starts with the same colors as the palette. Adding or removing a color changes both lists in one step.

### 3 Dither

At the top is a full-width, 28 px high **tone strip**, drawn with the current method, strength, and palette. It ignores the adjustments and is updated together with the image.

**Method** is a four-part switch: **Diffusion**, **Ordered**, **Bayer**, **Random**. Switching back to a method during the session restores the values last used for it.

| Method | Controls |
|---|---|
| Diffusion | Matrix; Serpentine checkbox, "Alternate direction on each row"; Strength |
| Ordered | Matrix; Strength |
| Bayer | Size menu: 2x2, 4x4, 8x8, 16x16, 3x3, 5x3, 3x5, or Other, which shows width and height menus with powers of two; Strength |
| Random | Minimum and Maximum; "Separate red, green, and blue" checkbox, which shows three pairs; Seed field with **New seed**; in batch mode, "Vary on each frame" |

- **Matrix picker.** The button shows the current name. It opens a list in which every entry has its name and a tone strip in black and white at full strength. Arrow keys move through the list and preview on the image; Enter keeps the choice and Escape restores the old one.
- **Custom matrix** is the last entry. It opens a dialog with a JSON field that starts with the current matrix, and validates as the user types. **Use matrix** is disabled until the JSON is valid.
- **Names** are written for people, such as "Floyd-Steinberg", "Jarvis, Judice, Ninke", and "Clustered dot 4x4". The original ID is in the tooltip.
- **Strength** has a slider from -100% to 100% for Ordered and Bayer, and 0% to 100% for Diffusion. The number field accepts values outside those ranges.
- **Color palette hint.** With Ordered or Bayer, a non-gray palette, and 100% strength, show "Full strength often distorts color palettes." and a **Set to 64%** button. This follows didder's advice. Never change the strength automatically.
- Random ranges are shown as percentages; -50% and 50% are the defaults.

### 4 Output

- **Upscale:** a stepper from 1x, with the tooltip "Repeats each pixel so the pattern stays sharp".
- **Export size:** the final dimensions, read-only. If it exceeds the limits, say so here and disable Export.

## 10. Batch mode

### Filmstrip

- Each cell shows the frame number, a thumbnail of the **original** image, the file name, and its status. Thumbnails are not dithered, because shrinking a dithered image creates false patterns.
- Status is an icon with a tooltip: waiting, done, or failed. There is no icon if nothing has been applied to that frame. The selected frame is inverted.
- Click a frame to show it. Shift+click and Ctrl or Cmd+click mark several for moving or removing.
- Reorder by dragging, or with the **Move** buttons on the selected frame. Both are required, so dragging is never the only way.
- **Add images** is the last cell. Only visible cells are rendered.

### Applying settings

The panel footer always shows where the user stands:

| State | Message | Button |
|---|---|---|
| Never applied | "Settings shown on frame 3 only." | **Apply to all 24 frames** (red) |
| Changed since | "Changed since last apply. Other frames use the earlier settings." | **Apply to all 24 frames** (red) |
| Applying | "Applying: 9 of 24" with a progress bar | **Export batch**, not red |
| Applied | "All 24 frames use these settings." | **Export batch** (red) |
| Some failed | "2 frames could not be processed." with **Show first** | **Export batch**, disabled |

If changes have not been applied, **Export batch** remains available as a plain button beside the red one. Pressing it opens a dialog that says "Apply your latest settings first?", with **Apply and export** and **Cancel**.

**Leave batch** asks for confirmation: "Keep frame 3 and close the other 23? You can undo this." Its buttons are **Keep frame 3** and **Stay in batch**.

## 11. Export

**Export image** opens a dialog with:

- **Format:** PNG or GIF.
- **PNG compression:** Default, Smallest file, Fastest, or None.
- The final size in pixels, and a file name field that starts as `portrait-dithered.png`.
- **Save image** (red) and **Copy image**, which copies a PNG. Leave Copy out if the browser does not support it.

**Export batch** adds a first choice:

- **Separate files:** saved as `grainwright-batch.zip`, with the options above.
- **Animated GIF:** frames per second, or **Original timing** if every frame has it; and Repeat: Forever, Once, or a number. Below the rate, show what GIF will really use, such as "Plays at 33.3 frames per second". Above 50, add "Some viewers play this more slowly".

If frames differ in size, list the first five and the number of others, with a **Show frame** button for each. Do this before the export starts.

While exporting, show the frame count, a progress bar, and **Cancel**. When an animated GIF is ready, show it in the dialog with **Stop** and **Play** buttons, and save it with **Save GIF**. Other files download as soon as they are ready.

The dialog remembers its settings until the page closes.

## 12. States and messages

Messages say what happened and what to do next. Import, render, and export problems appear above the image and stay until dismissed or solved. Field problems appear below the field.

| Code | Message |
|---|---|
| `unsupported_format` | "This file type is not supported. Try PNG, JPEG, WebP, GIF, BMP, or TIFF." |
| `decode_failed` | "This image could not be read. The file may be damaged." |
| `image_too_large` | "This image is 9,000 x 9,000 pixels. The limit is 64 megapixels and 32,767 pixels per side." |
| `fetch_blocked` | "This image could not be loaded. The site may not allow it, or the connection failed. Save the image and open the file, or copy and paste it here." |
| `fetch_http_error` | "The site answered with error 404. Check the address." |
| `no_image_in_paste` | "The clipboard does not contain an image or an image address." |
| `invalid_recipe`, `invalid_color`, `invalid_matrix` | The specific reason, next to the field. For example: "Row 2 has 3 values, but row 1 has 4." |
| `gif_palette_full` | "GIF allows 256 colors including transparency. Remove one color or export as PNG." |
| `out_of_memory` | "The browser ran out of memory. Try a smaller size or fewer frames." |
| `engine_crashed` | "These settings stopped the image engine twice. Undo the last change to continue." with an **Undo** button |
| `batch_not_applied` | The apply dialog in section 10 |
| `frame_size_mismatch` | The list in section 11 |
| `missing_frame_delay` | "Some frames have no original timing. Choose a frame rate instead." |
| `export_too_large` | "The ZIP would be too large. Export fewer frames or reduce the size." |
| `cancelled` | No message |

Values in these messages are examples; use the real ones.

- **Loading:** if an import takes longer than 300 ms, name the file: "Opening portrait.jpg". For several files, add a count.
- **Skipped files:** "3 of 12 files could not be opened." with a list that can be expanded.
- **Closing the page:** if an image is open, ask the browser to confirm, as nothing is kept.

## 13. Keyboard and accessibility

| Keys | Action |
|---|---|
| Ctrl/Cmd+O | Open |
| Ctrl/Cmd+V | Paste an image or address |
| Ctrl/Cmd+Z | Undo |
| Ctrl/Cmd+Shift+Z, Ctrl+Y | Redo |
| Ctrl/Cmd+S | Open the export dialog |
| With the image focused: `+`, `-`, `0`, `1`, arrows, `O` | Zoom in, zoom out, Fit, 100%, pan, original |
| With the filmstrip focused: arrows, Home, End, Delete | Choose or remove a frame |

- Single-key shortcuts work only when the image or filmstrip has focus. In a text field with uncommitted typing, undo affects the text.
- **Focus** is a 2 px `ink` outline with a 2 px gap in the background color. On an inverted item, the gap keeps it visible. Never remove it.
- Use native elements: `button`, `input type="range"`, `select`, and `dialog`. Dialogs trap focus, close with Escape, and return focus to the control that opened them.
- The method switch is a radio group, the matrix picker and filmstrip are list boxes, and the phone sections are tabs.
- Every field has a visible label. Values are announced with units, such as "Contrast, 20 percent".
- Announce through a polite live region: image opened, undo, redo, batch progress every 25%, and export finished. Do not announce every preview.
- The image canvas is labeled with the file name, size, and method.
- All enabled controls have distinct hover, pressed, and disabled states, and use `cursor: pointer`. A disabled control has a visible reason nearby.
- Target WCAG 2.2 AA and support forced-colors mode.

## 14. Copy

- Use plain verbs that name the result: "Export image", not "Go" or "Process".
- Avoid praise and marketing language. Do not use emoji or em dashes.
- Use "frame" for every image in a batch and "image" everywhere else.
- **About** shows the version, a one-sentence description, credit to didder and dither, the license (GPL-3.0-or-later), a link to the source code, and third-party notices.
- The logo for now is the name set in Geist Serif. The favicon is a plain square until a separate mark is designed.

## 15. Implementation

- Use **Svelte with Vite**, in TypeScript, building to static files. It adds little runtime code, and this interface is mostly small state updates. Do not add a component library or a CSS framework.
- Put the tokens from sections 2 to 4 in one CSS file as custom properties. Components must not contain raw colors or font names.
- The UI reads and changes the document only through the session API in SPEC.md section 10. View state belongs to the UI: zoom, pan, theme, open sections, marked frames, and export options.
- Draw tone strips through `renderRamp`, never as stored images. Cache the ones in the matrix picker.

**The UI is done when:**

1. Every control in sections 7 to 11 works with a mouse, touch, and keyboard alone.
2. Every message in section 12 can be triggered in a test and has a way forward.
3. Automated accessibility checks pass in both themes, and the main tasks have been completed with a screen reader.
4. Screenshots are reviewed at 375, 768, 1100, and 1600 px in both themes, and at 200% zoom.
5. Opening several files, pasting several, and opening an animated GIF all stay in single mode until the user chooses a batch.
6. No screen shows more than one red element.
