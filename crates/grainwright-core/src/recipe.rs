// SPDX-License-Identifier: GPL-3.0-or-later

use serde::{Deserialize, Serialize};

use crate::adjust;
use crate::image::check_size;
use crate::quantize::median_cut;
use crate::{
    DiffusionMatrix, Error, ErrorCode, Image, Method, OrderedMatrix, Palette, Plan, RandomRange,
    Rgb, Rgba,
};

/// All settings that turn a source image into a dithered one. SPEC.md section 3
/// describes the JSON form.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Recipe {
    /// Format version, always 1.
    pub version: u32,
    /// New size.
    pub resize: Resize,
    /// Whether to remove color.
    pub grayscale: bool,
    /// From -100 to 100.
    pub saturation: f64,
    /// From -100 to 100.
    pub contrast: f64,
    /// From -100 to 100.
    pub brightness: f64,
    /// Colors to dither with.
    pub palette: PaletteSource,
    /// Colors that replace the palette after dithering.
    pub recolor: Option<Vec<Rgba>>,
    /// How to dither.
    pub method: MethodSettings,
    /// Usually from -1 to 1.
    pub strength: f64,
    /// How often to repeat each pixel on export.
    pub upscale: u32,
}

/// New image size. If only one side is set, the other keeps the proportions.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Resize {
    /// Width in pixels.
    pub width: Option<usize>,
    /// Height in pixels.
    pub height: Option<usize>,
}

/// Where the palette comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum PaletteSource {
    /// Chosen colors.
    Fixed {
        /// 2 to 256 colors.
        colors: Vec<Rgb>,
    },
    /// Colors picked from the adjusted image.
    Auto {
        /// A power of two from 2 to 256.
        count: usize,
    },
}

/// A [`Method`] in the form recipes store it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
#[serde(deny_unknown_fields)]
pub enum MethodSettings {
    /// Random noise.
    Random {
        /// The same seed always gives the same noise.
        seed: u32,
        /// Whether each frame of a batch gets different noise.
        vary_per_frame: bool,
        /// How much noise to add.
        range: RangeSettings,
    },
    /// A Bayer matrix.
    Bayer {
        /// Width.
        x: u32,
        /// Height.
        y: u32,
    },
    /// Any other ordered matrix.
    Ordered {
        /// A name or a custom matrix.
        matrix: OrderedChoice,
    },
    /// Error diffusion.
    Diffusion {
        /// A name or a custom matrix.
        matrix: DiffusionChoice,
        /// Whether to alternate direction on each row.
        serpentine: bool,
    },
}

/// Noise limits as fractions of the full channel range.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase", deny_unknown_fields)]
pub enum RangeSettings {
    /// The same limits for every channel.
    Uniform {
        /// Lower limit.
        min: f64,
        /// Upper limit.
        max: f64,
    },
    /// Minimum and maximum for each channel.
    Rgb {
        /// Red.
        r: (f64, f64),
        /// Green.
        g: (f64, f64),
        /// Blue.
        b: (f64, f64),
    },
}

/// A built-in or custom ordered matrix.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum OrderedChoice {
    /// Name of a built-in matrix.
    Named(String),
    /// A custom matrix.
    Custom {
        /// Rows of cells.
        matrix: Vec<Vec<u32>>,
        /// Divisor for every cell.
        max: u32,
    },
}

/// A built-in or custom error diffusion matrix.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum DiffusionChoice {
    /// Name of a built-in matrix.
    Named(String),
    /// Rows of weights.
    Custom(Vec<Vec<f32>>),
}

impl Default for Recipe {
    fn default() -> Self {
        Self {
            version: 1,
            resize: Resize::default(),
            grayscale: false,
            saturation: 0.0,
            contrast: 0.0,
            brightness: 0.0,
            palette: PaletteSource::Fixed {
                colors: vec![[0; 3], [255; 3]],
            },
            recolor: None,
            method: MethodSettings::Diffusion {
                matrix: DiffusionChoice::Named("FloydSteinberg".into()),
                serpentine: true,
            },
            strength: 1.0,
            upscale: 1,
        }
    }
}

impl MethodSettings {
    /// Resolves names and checks values. `frame` is the position in a batch.
    pub fn resolve(&self, frame: u32) -> Result<Method, Error> {
        Ok(match self {
            &Self::Random {
                seed,
                vary_per_frame,
                range,
            } => Method::Random {
                seed: if vary_per_frame {
                    seed.wrapping_add(frame)
                } else {
                    seed
                },
                range: match range {
                    RangeSettings::Uniform { min, max } => RandomRange::Uniform {
                        min: min as f32,
                        max: max as f32,
                    },
                    RangeSettings::Rgb { r, g, b } => {
                        RandomRange::Rgb([r, g, b].map(|(min, max)| (min as f32, max as f32)))
                    }
                },
            },
            &Self::Bayer { x, y } => Method::Ordered(OrderedMatrix::bayer(x, y)?),
            Self::Ordered {
                matrix: OrderedChoice::Named(name),
            } => Method::Ordered(OrderedMatrix::named(name)?),
            Self::Ordered {
                matrix: OrderedChoice::Custom { matrix, max },
            } => Method::Ordered(OrderedMatrix::new(matrix, *max)?),
            Self::Diffusion { matrix, serpentine } => Method::Diffusion {
                matrix: match matrix {
                    DiffusionChoice::Named(name) => DiffusionMatrix::named(name)?,
                    DiffusionChoice::Custom(rows) => DiffusionMatrix::new(rows)?,
                },
                serpentine: *serpentine,
            },
        })
    }
}

impl Recipe {
    /// Reads and checks a recipe.
    pub fn from_json(json: &str) -> Result<Self, Error> {
        #[derive(Deserialize)]
        struct Version {
            version: u32,
        }
        let unreadable = |e: serde_json::Error| {
            Error::new(ErrorCode::InvalidRecipe, format!("Invalid recipe: {e}."))
        };
        // Checked first, because other versions may have other fields.
        let Version { version } = serde_json::from_str(json).map_err(unreadable)?;
        if version != 1 {
            return Err(Error::recipe(
                "version",
                format!("Recipe version {version} is not supported."),
            ));
        }
        let recipe: Self = serde_json::from_str(json).map_err(unreadable)?;
        recipe.validate()?;
        Ok(recipe)
    }

    /// Writes the recipe as JSON.
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).expect("recipes have no values that JSON cannot hold")
    }

    /// Checks everything that does not depend on the image.
    pub fn validate(&self) -> Result<(), Error> {
        for side in [self.resize.width, self.resize.height]
            .into_iter()
            .flatten()
        {
            if !(1..=32_767).contains(&side) {
                return Err(Error::recipe(
                    "resize",
                    "Width and height must be from 1 to 32,767.",
                ));
            }
        }
        for (field, name, value) in [
            ("saturation", "Saturation", self.saturation),
            ("contrast", "Contrast", self.contrast),
            ("brightness", "Brightness", self.brightness),
        ] {
            if !(-100.0..=100.0).contains(&value) {
                return Err(Error::recipe(
                    field,
                    format!("{name} must be from -100 to 100."),
                ));
            }
        }
        if self.upscale == 0 {
            return Err(Error::recipe("upscale", "Upscale must be at least 1."));
        }
        let count = match &self.palette {
            PaletteSource::Fixed { colors } => {
                Palette::new(colors)?;
                colors.len()
            }
            &PaletteSource::Auto { count } => {
                if !count.is_power_of_two() || !(2..=256).contains(&count) {
                    return Err(Error::recipe(
                        "palette",
                        "The number of colors must be 2, 4, 8, 16, 32, 64, 128, or 256.",
                    ));
                }
                count
            }
        };
        if let Some(recolor) = &self.recolor
            && recolor.len() != count
        {
            return Err(Error::recipe(
                "recolor",
                format!(
                    "Recolor has {} colors, but the palette has {count}. They must match.",
                    recolor.len()
                ),
            ));
        }
        // Building a plan checks the method and strength.
        let black_and_white = Palette::new(&[[0; 3], [255; 3]])?;
        self.plan(black_and_white, 0).map(|_| ())
    }

    /// Image size after resizing, before upscaling.
    pub fn output_size(&self, width: usize, height: usize) -> Result<(usize, usize), Error> {
        let follow = |side: usize, own: usize, other: usize| {
            let scaled = side as f64 * own as f64 / other as f64;
            ((scaled + 0.5).floor()).max(1.0) as usize
        };
        let size = match (self.resize.width, self.resize.height) {
            (None, None) => (width, height),
            (Some(w), None) => (w, follow(w, height, width)),
            (None, Some(h)) => (follow(h, width, height), h),
            (Some(w), Some(h)) => (w, h),
        };
        check_size(size.0, size.1)?;
        Ok(size)
    }

    /// Stage 1. Returns `None` if the size stays the same.
    pub fn resized(&self, source: &Image) -> Result<Option<Image>, Error> {
        let (width, height) = self.output_size(source.width(), source.height())?;
        let same = (width, height) == (source.width(), source.height());
        Ok((!same).then(|| adjust::resize(source, width, height)))
    }

    /// Whether the image is converted to grayscale.
    pub fn grayscale_active(&self) -> bool {
        let gray_palette = match &self.palette {
            PaletteSource::Fixed { colors } => colors.iter().all(|[r, g, b]| r == g && g == b),
            PaletteSource::Auto { .. } => false,
        };
        self.grayscale || self.saturation <= -100.0 || gray_palette
    }

    /// Stages 2 to 5.
    pub fn adjust(&self, image: &mut Image) {
        if self.grayscale_active() {
            adjust::grayscale(image);
        }
        if self.saturation != 0.0 && self.saturation > -100.0 {
            adjust::saturation(image, self.saturation);
        }
        if self.contrast != 0.0 {
            adjust::contrast(image, self.contrast);
        }
        if self.brightness != 0.0 {
            adjust::brightness(image, self.brightness);
        }
    }

    /// Stage 6, for an adjusted image.
    pub fn resolve_palette(&self, adjusted: &Image) -> Result<Palette, Error> {
        match &self.palette {
            PaletteSource::Fixed { colors } => Palette::new(colors),
            &PaletteSource::Auto { count } => Palette::new(&median_cut(adjusted, count)),
        }
    }

    /// Prepares stage 7. `frame` is the position in a batch.
    pub fn plan(&self, palette: Palette, frame: u32) -> Result<Plan, Error> {
        let method = self.method.resolve(frame)?;
        Plan::new(
            palette,
            &method,
            self.strength as f32,
            self.grayscale_active(),
        )
    }

    /// The colors of the finished image.
    pub fn output_colors(&self, palette: &Palette) -> Vec<Rgba> {
        match &self.recolor {
            Some(colors) => colors.clone(),
            None => palette
                .colors()
                .iter()
                .map(|&[r, g, b]| [r, g, b, 255])
                .collect(),
        }
    }

    /// Runs stages 1 to 7. `frame` is the position in a batch.
    pub fn render(&self, source: &Image, frame: u32) -> Result<Rendered, Error> {
        self.validate()?;
        let mut adjusted = match self.resized(source)? {
            Some(image) => image,
            None => source.clone(),
        };
        self.adjust(&mut adjusted);
        let palette = self.resolve_palette(&adjusted)?;
        let colors = self.output_colors(&palette);
        let plan = self.plan(palette, frame)?;
        let indices = plan.dither(adjusted.rgba(), adjusted.width(), adjusted.height());
        Ok(Rendered {
            adjusted,
            indices,
            colors,
        })
    }
}

/// A dithered image as palette indices.
#[derive(Debug, Clone)]
pub struct Rendered {
    pub(crate) adjusted: Image,
    pub(crate) indices: Vec<u8>,
    pub(crate) colors: Vec<Rgba>,
}

impl Rendered {
    /// Combines the results of separate stages.
    ///
    /// # Panics
    ///
    /// If there is not one index per pixel, or an index has no color.
    pub fn new(adjusted: Image, indices: Vec<u8>, colors: Vec<Rgba>) -> Self {
        assert_eq!(indices.len(), adjusted.pixels().len(), "index count");
        assert!(
            indices.iter().all(|&i| usize::from(i) < colors.len()),
            "index without color"
        );
        Self {
            adjusted,
            indices,
            colors,
        }
    }

    /// Width before upscaling.
    pub fn width(&self) -> usize {
        self.adjusted.width()
    }

    /// Height before upscaling.
    pub fn height(&self) -> usize {
        self.adjusted.height()
    }

    /// Palette indices, row by row.
    pub fn indices(&self) -> &[u8] {
        &self.indices
    }

    /// The colors the indices refer to.
    pub fn colors(&self) -> &[Rgba] {
        &self.colors
    }

    /// Finished RGBA pixels before upscaling.
    pub fn rgba(&self) -> Vec<u8> {
        let mut out = vec![0; self.indices.len() * 4];
        crate::composite(&self.indices, self.adjusted.rgba(), &self.colors, &mut out);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_round_trip() {
        let recipe = Recipe::default();
        assert_eq!(Recipe::from_json(&recipe.to_json()).unwrap(), recipe);

        // Written by hand from SPEC.md section 3.
        let json = r#"{
            "version": 1, "resize": {"width": 40, "height": null}, "grayscale": false,
            "saturation": -20, "contrast": 0, "brightness": 5.5,
            "palette": {"kind": "auto", "count": 4},
            "recolor": [[1, 2, 3, 4], [0, 0, 0, 255], [9, 9, 9, 9], [255, 255, 255, 0]],
            "method": {"kind": "random", "seed": 4294967295, "varyPerFrame": true,
                       "range": {"mode": "rgb", "r": [-0.5, 0.5], "g": [0, 1], "b": [0, 0.1]}},
            "strength": 0.64, "upscale": 3
        }"#;
        let recipe = Recipe::from_json(json).unwrap();
        assert_eq!(recipe.resize.width, Some(40));
        assert_eq!(Recipe::from_json(&recipe.to_json()).unwrap(), recipe);
        // The frame number is added to the seed and wraps around.
        let Method::Random { seed, .. } = recipe.method.resolve(2).unwrap() else {
            panic!()
        };
        assert_eq!(seed, 1);

        for method in [
            r#"{"kind": "bayer", "x": 4, "y": 2}"#,
            r#"{"kind": "ordered", "matrix": "ClusteredDot4x4"}"#,
            r#"{"kind": "ordered", "matrix": {"matrix": [[0, 1]], "max": 2}}"#,
            r#"{"kind": "diffusion", "matrix": "Atkinson", "serpentine": false}"#,
            r#"{"kind": "diffusion", "matrix": [[0, 0.5], [0.5, 0]], "serpentine": true}"#,
        ] {
            let parsed: MethodSettings = serde_json::from_str(method).unwrap();
            assert!(parsed.resolve(0).is_ok(), "{method}");
        }
    }

    #[test]
    fn validation_names_the_field() {
        let field = |change: fn(&mut Recipe)| {
            let mut recipe = Recipe::default();
            change(&mut recipe);
            recipe.validate().unwrap_err().field.unwrap()
        };
        assert_eq!(field(|r| r.resize.width = Some(0)), "resize");
        assert_eq!(field(|r| r.contrast = 101.0), "contrast");
        assert_eq!(field(|r| r.saturation = f64::NAN), "saturation");
        assert_eq!(field(|r| r.upscale = 0), "upscale");
        assert_eq!(field(|r| r.strength = f64::INFINITY), "strength");
        assert_eq!(
            field(|r| r.palette = PaletteSource::Auto { count: 3 }),
            "palette"
        );
        assert_eq!(
            field(|r| r.palette = PaletteSource::Auto { count: 512 }),
            "palette"
        );
        assert_eq!(
            field(|r| r.palette = PaletteSource::Fixed {
                colors: vec![[0; 3]]
            }),
            "palette"
        );
        assert_eq!(field(|r| r.recolor = Some(vec![[0; 4]; 3])), "recolor");
        assert_eq!(
            field(|r| r.method = MethodSettings::Bayer { x: 3, y: 4 }),
            "method"
        );
        let newer = Recipe::default()
            .to_json()
            .replace("\"version\":1", "\"version\":2,\"new\":0");
        assert_eq!(
            Recipe::from_json(&newer).unwrap_err().field,
            Some("version")
        );
    }

    #[test]
    fn output_size_keeps_proportions() {
        let size = |width, height| {
            let recipe = Recipe {
                resize: Resize { width, height },
                ..Recipe::default()
            };
            recipe.output_size(300, 200)
        };
        assert_eq!(size(None, None).unwrap(), (300, 200));
        assert_eq!(size(Some(100), None).unwrap(), (100, 67));
        assert_eq!(size(None, Some(1)).unwrap(), (2, 1));
        assert_eq!(size(Some(1), None).unwrap(), (1, 1));
        assert_eq!(size(Some(7), Some(9)).unwrap(), (7, 9));
        assert_eq!(
            size(Some(30_000), None).unwrap_err().code,
            ErrorCode::ImageTooLarge
        );
    }

    #[test]
    fn gray_palettes_force_grayscale() {
        let mut recipe = Recipe::default();
        assert!(recipe.grayscale_active());
        recipe.recolor = Some(vec![[255, 0, 0, 255], [0, 0, 255, 255]]);
        assert!(recipe.grayscale_active());
        recipe.palette = PaletteSource::Fixed {
            colors: vec![[0; 3], [255, 0, 0]],
        };
        assert!(!recipe.grayscale_active());
        recipe.saturation = -100.0;
        assert!(recipe.grayscale_active());
    }
}
