// SPDX-License-Identifier: GPL-3.0-or-later

use std::ops::Range;
use std::sync::Arc;

use crate::adjust::{self, Adjustments};
use crate::quantize::MedianCut;
use crate::recipe::PaletteSource;
use crate::{Error, Image, Job, Method, Palette, Recipe, Rendered, Rgb, Rgba, composite};

/// Renders one image with changing recipes.
///
/// Work is split into short steps, so a caller can stop between them when a
/// newer recipe arrives. The result of each stage is kept, and a new recipe
/// starts from the first stage it affects. Neither ever changes the output.
#[derive(Debug)]
pub struct Engine {
    source: Arc<Image>,
    target: Option<Target>,
    // Results of each stage. A missing one still has to be made.
    resized: Option<Arc<Image>>,
    adjusted: Option<Adjusted>,
    palette: Option<Resolved>,
    dithered: Option<Dithered>,
    /// Rows already returned for the current recipe.
    returned: usize,
}

/// What the current recipe asks for.
#[derive(Debug)]
struct Target {
    recipe: Recipe,
    frame: u32,
    size: (usize, usize),
    /// Whether `dithered` is known to fit the recipe.
    dither_checked: bool,
}

#[derive(Debug)]
struct Adjusted {
    settings: Adjustments,
    state: AdjustState,
}

/// Rows are adjusted shortly before they are dithered, so that the first ones
/// can be shown soon.
#[derive(Debug)]
enum AdjustState {
    /// Rows from `rows` on are not filled in yet.
    Building {
        image: Image,
        rows: usize,
    },
    Ready(Arc<Image>),
}

#[derive(Debug)]
struct Resolved {
    source: PaletteSource,
    state: PaletteState,
}

#[derive(Debug)]
enum PaletteState {
    Building(MedianCut),
    Ready(Palette),
}

#[derive(Debug)]
struct Dithered {
    key: DitherKey,
    job: Job,
    rows: usize,
    /// See [`crate::Plan::rows_ahead`].
    rows_ahead: usize,
    indices: Vec<u8>,
}

#[derive(Debug, PartialEq)]
struct DitherKey {
    method: Method,
    strength: f64,
    grayscale: bool,
    palette: Vec<Rgb>,
}

impl Engine {
    /// Takes the image to render.
    pub fn new(source: Image) -> Self {
        Self {
            source: Arc::new(source),
            target: None,
            resized: None,
            adjusted: None,
            palette: None,
            dithered: None,
            returned: 0,
        }
    }

    /// The image as opened.
    pub fn source(&self) -> &Image {
        &self.source
    }

    /// The image after resizing and before any other change.
    pub fn resized_source(&self, recipe: &Recipe) -> Result<Arc<Image>, Error> {
        let (width, height) = recipe.output_size(self.source.width(), self.source.height())?;
        let fits = |image: &&Arc<Image>| (image.width(), image.height()) == (width, height);
        if let Some(image) = [Some(&self.source), self.resized.as_ref()]
            .into_iter()
            .flatten()
            .find(fits)
        {
            return Ok(image.clone());
        }
        Ok(Arc::new(adjust::resize(&self.source, width, height)))
    }

    /// Switches to a recipe. `frame` is the position in a batch.
    ///
    /// If the recipe is not valid, the engine keeps the one it had.
    pub fn begin(&mut self, recipe: &Recipe, frame: u32) -> Result<(), Error> {
        recipe.validate()?;
        let size = recipe.output_size(self.source.width(), self.source.height())?;

        // Each stage that no longer fits also drops the ones built on it.
        if self
            .resized
            .as_ref()
            .is_some_and(|i| (i.width(), i.height()) != size)
        {
            self.resized = None;
            self.adjusted = None;
        }
        let settings = Adjustments::new(recipe);
        if self
            .adjusted
            .as_ref()
            .is_some_and(|a| a.settings != settings)
        {
            self.adjusted = None;
        }
        if self.adjusted.is_none() {
            self.dithered = None;
        }
        let from_image = matches!(recipe.palette, PaletteSource::Auto { .. });
        if self
            .palette
            .as_ref()
            .is_some_and(|p| p.source != recipe.palette)
            || (from_image && self.adjusted.is_none())
        {
            self.palette = None;
        }
        self.target = Some(Target {
            recipe: recipe.clone(),
            frame,
            size,
            dither_checked: false,
        });
        self.returned = 0;
        Ok(())
    }

    /// Size of the output before upscaling.
    pub fn output_size(&self) -> Option<(usize, usize)> {
        self.target.as_ref().map(|t| t.size)
    }

    /// The colors used for dithering, once they are known.
    pub fn palette(&self) -> Option<&[Rgb]> {
        match &self.palette.as_ref()?.state {
            PaletteState::Ready(palette) => Some(palette.colors()),
            PaletteState::Building(_) => None,
        }
    }

    /// Whether every row has been returned.
    pub fn is_finished(&self) -> bool {
        self.target
            .as_ref()
            .is_some_and(|t| self.returned == t.size.1)
    }

    /// Does a short piece of work, of about `max_pixels` where possible.
    ///
    /// Appends the RGBA pixels of rows that are now finished to `out` and
    /// returns which rows they are. The range is often empty, because most
    /// stages do not produce output. Rows always come in order.
    pub fn step(&mut self, max_pixels: usize, out: &mut Vec<u8>) -> Range<usize> {
        let nothing = self.returned..self.returned;
        let Some(target) = &mut self.target else {
            return nothing;
        };
        let (width, height) = target.size;
        let max_rows = (max_pixels / width).max(1);

        let Some(resized) = &self.resized else {
            let same = (self.source.width(), self.source.height()) == target.size;
            self.resized = Some(if same {
                self.source.clone()
            } else {
                Arc::new(adjust::resize(&self.source, width, height))
            });
            return nothing;
        };

        let adjusted = self.adjusted.get_or_insert_with(|| {
            let settings = Adjustments::new(&target.recipe);
            let state = if settings.is_neutral() {
                AdjustState::Ready(resized.clone())
            } else {
                let rgba = vec![0; width * height * 4];
                AdjustState::Building {
                    image: Image {
                        width,
                        height,
                        rgba,
                    },
                    rows: 0,
                }
            };
            Adjusted { settings, state }
        });
        // How many rows the next stage needs. An automatic palette needs all.
        let started = self.dithered.as_ref().filter(|_| target.dither_checked);
        let needed = match started {
            Some(d) => height.min(d.rows + max_rows + d.rows_ahead),
            None if matches!(target.recipe.palette, PaletteSource::Fixed { .. }) => 0,
            None => height,
        };
        if let AdjustState::Building { image, rows } = &mut adjusted.state {
            if *rows < needed {
                let end = height.min(*rows + max_rows);
                let bytes = *rows * width * 4..end * width * 4;
                let part = &mut image.rgba[bytes.clone()];
                part.copy_from_slice(&resized.rgba()[bytes]);
                adjusted.settings.apply(part.as_chunks_mut().0);
                *rows = end;
                return nothing;
            }
            if *rows == height {
                let rgba = std::mem::take(&mut image.rgba);
                adjusted.state = AdjustState::Ready(Arc::new(Image {
                    width,
                    height,
                    rgba,
                }));
            }
        }
        let image = match &adjusted.state {
            AdjustState::Building { image, .. } => image,
            AdjustState::Ready(image) => image,
        };

        let checked = "the recipe was validated";
        let palette = self.palette.get_or_insert_with(|| Resolved {
            source: target.recipe.palette.clone(),
            state: match &target.recipe.palette {
                PaletteSource::Fixed { colors } => {
                    PaletteState::Ready(Palette::new(colors).expect(checked))
                }
                &PaletteSource::Auto { count } => {
                    PaletteState::Building(MedianCut::new(image, count))
                }
            },
        });
        let palette = match &mut palette.state {
            PaletteState::Ready(palette) => palette,
            PaletteState::Building(cut) => {
                if let Some(colors) = cut.step() {
                    palette.state = PaletteState::Ready(Palette::new(&colors).expect(checked));
                }
                return nothing;
            }
        };

        if !target.dither_checked {
            let recipe = &target.recipe;
            let key = DitherKey {
                method: recipe.method.resolve(target.frame).expect(checked),
                strength: recipe.strength,
                grayscale: recipe.grayscale_active(),
                palette: palette.colors().to_vec(),
            };
            if self.dithered.as_ref().is_none_or(|d| d.key != key) {
                // Free the old one before making room for the new one.
                self.dithered = None;
                let plan = recipe.plan(palette.clone(), target.frame).expect(checked);
                self.dithered = Some(Dithered {
                    key,
                    job: plan.start(width, height),
                    rows: 0,
                    rows_ahead: plan.rows_ahead(),
                    indices: vec![0; width * height],
                });
            }
            target.dither_checked = true;
            return nothing;
        }
        let dithered = self.dithered.as_mut().expect("it was just made");

        let start = self.returned;
        if start == height {
            return nothing;
        }
        if start == dithered.rows {
            dithered.rows = dithered
                .job
                .step(image.rgba(), &mut dithered.indices, max_rows)
                .end;
        }
        let end = dithered.rows.min(start + max_rows);
        let position = out.len();
        out.resize(position + (end - start) * width * 4, 0);
        composite(
            &dithered.indices[start * width..end * width],
            &image.rgba()[start * width * 4..end * width * 4],
            &colors(&target.recipe, palette),
            &mut out[position..],
        );
        self.returned = end;
        start..end
    }

    /// Calls `f` with the finished image, for example to write a file. Returns
    /// `None` if the image is not finished.
    pub fn with_rendered<T>(&mut self, f: impl FnOnce(&Rendered) -> T) -> Option<T> {
        let rendered = self.take_rendered()?;
        let result = f(&rendered);
        self.dithered.as_mut()?.indices = rendered.indices;
        Some(result)
    }

    /// Finishes the current recipe and returns the image.
    pub(crate) fn into_rendered(mut self) -> Option<Rendered> {
        self.target.as_ref()?;
        let mut unused = Vec::new();
        while !self.is_finished() {
            unused.clear();
            self.step(1 << 20, &mut unused);
        }
        self.take_rendered()
    }

    fn take_rendered(&mut self) -> Option<Rendered> {
        if !self.is_finished() {
            return None;
        }
        let PaletteState::Ready(palette) = &self.palette.as_ref()?.state else {
            return None;
        };
        let AdjustState::Ready(adjusted) = &self.adjusted.as_ref()?.state else {
            return None;
        };
        Some(Rendered {
            colors: colors(&self.target.as_ref()?.recipe, palette),
            adjusted: adjusted.clone(),
            indices: std::mem::take(&mut self.dithered.as_mut()?.indices),
        })
    }
}

/// The colors of the finished image.
fn colors(recipe: &Recipe, palette: &Palette) -> Vec<Rgba> {
    match &recipe.recolor {
        Some(colors) => colors.clone(),
        None => palette
            .colors()
            .iter()
            .map(|&[r, g, b]| [r, g, b, 255])
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{MethodSettings, Resize};

    fn image() -> Image {
        let pixel = |i: usize| {
            [
                (i * 7) as u8,
                (i / 3) as u8,
                (i * i) as u8,
                (i % 200) as u8 + 56,
            ]
        };
        Image::new(40, 30, (0..1200).flat_map(pixel).collect()).unwrap()
    }

    fn finish(engine: &mut Engine) -> Vec<u8> {
        let mut out = Vec::new();
        while !engine.is_finished() {
            engine.step(100, &mut out);
        }
        out
    }

    /// The stages that are ready before any work: resize, adjust, palette, and
    /// dither.
    fn kept(change: fn(&mut Recipe)) -> [bool; 4] {
        let mut engine = Engine::new(image());
        let mut recipe = Recipe {
            palette: PaletteSource::Fixed {
                colors: vec![[0; 3], [200, 30, 40], [255; 3]],
            },
            contrast: 10.0,
            ..Recipe::default()
        };
        engine.begin(&recipe, 0).unwrap();
        finish(&mut engine);
        change(&mut recipe);
        engine.begin(&recipe, 0).unwrap();
        let before = [
            engine.resized.is_some(),
            engine.adjusted.is_some(),
            engine.palette.is_some(),
            engine.dithered.is_some(),
        ];
        // Whether dithering can be reused is only known after this step.
        let mut out = Vec::new();
        while out.is_empty() {
            engine.step(1, &mut out);
        }
        let dithered = engine.dithered.as_ref().unwrap().rows == 30;
        [before[0], before[1], before[2], before[3] && dithered]
    }

    /// The table in SPEC.md section 8.3.
    #[test]
    fn restarts_from_the_first_affected_stage() {
        assert_eq!(
            kept(|r| r.resize = Resize {
                width: Some(50),
                height: Some(30)
            }),
            [false, false, true, false]
        );
        for change in [
            (|r| r.grayscale = true) as fn(&mut Recipe),
            |r| r.saturation = 5.0,
            |r| r.contrast = 0.0,
            |r| r.brightness = 5.0,
        ] {
            assert_eq!(kept(change), [true, false, true, false]);
        }
        let colors = |r: &mut Recipe| {
            r.palette = PaletteSource::Fixed {
                colors: vec![[1, 2, 3], [255; 3]],
            };
        };
        assert_eq!(kept(colors), [true, true, false, false]);
        let auto = |r: &mut Recipe| r.palette = PaletteSource::Auto { count: 4 };
        assert_eq!(kept(auto), [true, true, false, false]);
        // An all-gray palette turns the image gray.
        let gray = |r: &mut Recipe| r.palette = Recipe::default().palette;
        assert_eq!(kept(gray), [true, false, false, false]);
        assert_eq!(kept(|r| r.strength = 0.5), [true, true, true, false]);
        let method = |r: &mut Recipe| r.method = MethodSettings::Bayer { x: 4, y: 4 };
        assert_eq!(kept(method), [true, true, true, false]);
        assert_eq!(kept(|r| r.recolor = Some(vec![[9; 4]; 3])), [true; 4]);
        assert_eq!(kept(|r| r.upscale = 4), [true; 4]);
    }

    #[test]
    fn an_invalid_recipe_changes_nothing() {
        let mut engine = Engine::new(image());
        engine.begin(&Recipe::default(), 0).unwrap();
        let expected = finish(&mut engine);
        engine.begin(&Recipe::default(), 0).unwrap();
        let mut out = Vec::new();
        engine.step(400, &mut out);
        let bad = Recipe {
            upscale: 0,
            ..Recipe::default()
        };
        assert!(engine.begin(&bad, 0).is_err());
        out.extend(finish(&mut engine));
        assert!(out == expected);
    }
}
