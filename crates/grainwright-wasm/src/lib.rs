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
