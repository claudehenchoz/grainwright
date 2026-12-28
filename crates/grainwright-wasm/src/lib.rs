// SPDX-License-Identifier: GPL-3.0-or-later

//! Browser bindings for the Grainwright engine. All image logic is in
//! `grainwright-core`.

use grainwright_core as core;
use wasm_bindgen::prelude::*;

fn js_error(error: core::Error) -> JsError {
    JsError::new(&error.message)
}

/// A dithering method.
#[wasm_bindgen]
pub struct Method(core::Method);

#[wasm_bindgen]
impl Method {
    /// Random noise with the same limits for every channel.
    pub fn random(seed: u32, min: f32, max: f32) -> Self {
        Self(core::Method::Random {
            seed,
            range: core::RandomRange::Uniform { min, max },
        })
    }

    /// A Bayer matrix.
    pub fn bayer(x: u32, y: u32) -> Result<Self, JsError> {
        let matrix = core::OrderedMatrix::bayer(x, y).map_err(js_error)?;
        Ok(Self(core::Method::Ordered(matrix)))
    }

    /// A built-in ordered matrix.
    pub fn ordered(name: &str) -> Result<Self, JsError> {
        let matrix = core::OrderedMatrix::named(name).map_err(js_error)?;
        Ok(Self(core::Method::Ordered(matrix)))
    }

    /// A built-in error diffusion matrix.
    pub fn diffusion(name: &str, serpentine: bool) -> Result<Self, JsError> {
        let matrix = core::DiffusionMatrix::named(name).map_err(js_error)?;
        Ok(Self(core::Method::Diffusion { matrix, serpentine }))
    }
}

/// An image and the render in progress for it.
#[wasm_bindgen]
pub struct Renderer {
    source: Vec<u8>,
    width: usize,
    height: usize,
    indices: Vec<u8>,
    pixels: Vec<u8>,
    colors: Vec<core::Rgba>,
    job: Option<core::Job>,
}

#[wasm_bindgen]
impl Renderer {
    /// Takes an RGBA image.
    #[wasm_bindgen(constructor)]
    pub fn new(source: Vec<u8>, width: usize, height: usize) -> Result<Self, JsError> {
        let pixels = width.checked_mul(height).filter(|&n| n > 0);
        let bytes = pixels.and_then(|n| n.checked_mul(4));
        let (Some(pixels), Some(bytes)) = (pixels, bytes) else {
            return Err(JsError::new("The image size is not valid."));
        };
        if source.len() != bytes {
            return Err(JsError::new("The image data does not match its size."));
        }
        Ok(Self {
            source,
            width,
            height,
            indices: vec![0; pixels],
            pixels: vec![0; bytes],
            colors: Vec::new(),
            job: None,
        })
    }

    /// Starts a render, replacing any that is not finished.
    ///
    /// `palette` has 3 bytes per color. Set `grayscale` only if red, green, and
    /// blue are equal in every pixel.
    pub fn begin(
        &mut self,
        palette: &[u8],
        method: &Method,
        strength: f32,
        grayscale: bool,
    ) -> Result<(), JsError> {
        let (colors, rest) = palette.as_chunks::<3>();
        if !rest.is_empty() {
            return Err(JsError::new("The palette data is incomplete."));
        }
        let palette = core::Palette::new(colors).map_err(js_error)?;
        self.colors = colors.iter().map(|&[r, g, b]| [r, g, b, 255]).collect();
        let plan = core::Plan::new(palette, &method.0, strength, grayscale).map_err(js_error)?;
        self.job = Some(plan.start(self.width, self.height));
        Ok(())
    }

    /// Renders up to `max_rows` more rows. Returns whether the image is done.
    pub fn step(&mut self, max_rows: usize) -> bool {
        let Some(job) = &mut self.job else {
            return true;
        };
        let rows = job.step(&self.source, &mut self.indices, max_rows);
        let pixels = rows.start * self.width..rows.end * self.width;
        let bytes = pixels.start * 4..pixels.end * 4;
        core::composite(
            &self.indices[pixels],
            &self.source[bytes.clone()],
            &self.colors,
            &mut self.pixels[bytes],
        );
        job.is_finished()
    }

    /// Copies the rendered RGBA pixels.
    pub fn pixels(&self) -> Vec<u8> {
        self.pixels.clone()
    }
}

/// An opened image.
#[wasm_bindgen]
pub struct Picture {
    image: core::Image,
    animation_frames: usize,
}

#[wasm_bindgen]
impl Picture {
    /// Opens an image file.
    pub fn open(file: &[u8], apply_exif: bool) -> Result<Self, JsError> {
        let core::Decoded {
            image,
            animation_frames,
        } = core::decode(file, apply_exif).map_err(js_error)?;
        Ok(Self {
            image,
            animation_frames,
        })
    }

    /// Takes RGBA pixels, for files that only the browser can open.
    #[wasm_bindgen(js_name = fromPixels)]
    pub fn from_pixels(rgba: Vec<u8>, width: usize, height: usize) -> Result<Self, JsError> {
        core::check_size(width, height).map_err(js_error)?;
        if rgba.len() != width * height * 4 {
            return Err(JsError::new("The image data does not match its size."));
        }
        let image = core::Image::new(width, height, rgba).map_err(js_error)?;
        Ok(Self {
            image,
            animation_frames: 1,
        })
    }

    /// Width in pixels.
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> usize {
        self.image.width()
    }

    /// Height in pixels.
    #[wasm_bindgen(getter)]
    pub fn height(&self) -> usize {
        self.image.height()
    }

    /// Number of frames in an animated GIF, otherwise 1.
    #[wasm_bindgen(getter, js_name = animationFrames)]
    pub fn animation_frames(&self) -> usize {
        self.animation_frames
    }

    /// Copies the RGBA pixels.
    pub fn pixels(&self) -> Vec<u8> {
        self.image.rgba().to_vec()
    }

    /// Runs the whole pipeline. `recipe` is JSON, and `frame` is the position
    /// in a batch.
    pub fn render(&self, recipe: &str, frame: u32) -> Result<Output, JsError> {
        let recipe = core::Recipe::from_json(recipe).map_err(js_error)?;
        recipe
            .render(&self.image, frame)
            .map(Output)
            .map_err(js_error)
    }
}

/// A finished image.
#[wasm_bindgen]
pub struct Output(core::Rendered);

#[wasm_bindgen]
impl Output {
    /// Copies the RGBA pixels, before upscaling.
    pub fn pixels(&self) -> Vec<u8> {
        self.0.rgba()
    }

    /// Writes a PNG file. `compression` is `default`, `none`, `fast`, or `best`.
    pub fn png(&self, upscale: u32, compression: &str) -> Result<Vec<u8>, JsError> {
        let compression = match compression {
            "default" => core::PngCompression::Default,
            "none" => core::PngCompression::None,
            "fast" => core::PngCompression::Fast,
            "best" => core::PngCompression::Best,
            _ => return Err(JsError::new("Unknown compression.")),
        };
        self.0.to_png(upscale, compression).map_err(js_error)
    }

    /// Writes a GIF file with one frame.
    pub fn gif(&self, upscale: u32) -> Result<Vec<u8>, JsError> {
        self.0.to_gif(upscale).map_err(js_error)
    }
}

/// Writes an animated GIF one frame at a time.
#[wasm_bindgen]
pub struct Animation(core::AnimationWriter);

#[wasm_bindgen]
impl Animation {
    /// Starts an animation that runs `plays` times, or endlessly if that is 0.
    /// `delay` is in hundredths of a second.
    #[wasm_bindgen(constructor)]
    pub fn new(first: &Output, delay: u16, plays: u16, upscale: u32) -> Result<Self, JsError> {
        core::AnimationWriter::new(&first.0, delay, plays, upscale)
            .map(Self)
            .map_err(js_error)
    }

    /// Adds a frame.
    pub fn push(&mut self, frame: &Output, delay: u16) -> Result<(), JsError> {
        self.0.push(&frame.0, delay).map_err(js_error)
    }

    /// Completes the file.
    pub fn finish(self) -> Vec<u8> {
        self.0.finish()
    }
}
