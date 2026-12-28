// SPDX-License-Identifier: GPL-3.0-or-later

//! Browser bindings for the Grainwright engine. All image logic is in
//! `grainwright-core`.
//!
//! Errors are thrown as plain objects: `{ code, field?, message }`.

use grainwright_core as core;
use wasm_bindgen::prelude::*;

type Result<T> = std::result::Result<T, JsValue>;

fn js_error(error: core::Error) -> JsValue {
    let json = serde_json::to_string(&error).expect("errors contain only text");
    js_sys::JSON::parse(&json).expect("the JSON is valid")
}

/// Renders one image with changing recipes.
#[wasm_bindgen]
pub struct Engine {
    engine: core::Engine,
    delays_cs: Vec<u32>,
    rows: Vec<u8>,
}

impl Engine {
    fn new(image: core::Image, delays_cs: Vec<u32>) -> Self {
        Self {
            engine: core::Engine::new(image),
            delays_cs,
            rows: Vec::new(),
        }
    }

    fn export<T>(&mut self, f: impl FnOnce(&core::Rendered) -> T) -> T {
        self.engine
            .with_rendered(f)
            .expect_throw("the render is not finished")
    }
}

#[wasm_bindgen]
impl Engine {
    /// Opens an image file.
    pub fn open(file: &[u8], apply_exif: bool) -> Result<Self> {
        let decoded = core::decode(file, apply_exif).map_err(js_error)?;
        Ok(Self::new(decoded.image, decoded.delays_cs))
    }

    /// Takes RGBA pixels, for files that only the browser can open.
    #[wasm_bindgen(js_name = fromPixels)]
    pub fn from_pixels(rgba: Vec<u8>, width: usize, height: usize) -> Result<Self> {
        core::check_size(width, height).map_err(js_error)?;
        assert_eq!(rgba.len(), width * height * 4, "image data size");
        Ok(Self::new(
            core::Image::new(width, height, rgba).map_err(js_error)?,
            Vec::new(),
        ))
    }

    /// Width of the opened image.
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> usize {
        self.engine.source().width()
    }

    /// Height of the opened image.
    #[wasm_bindgen(getter)]
    pub fn height(&self) -> usize {
        self.engine.source().height()
    }

    /// How long each frame of a GIF is shown, in hundredths of a second. Empty
    /// for other formats.
    #[wasm_bindgen(js_name = delaysCs)]
    pub fn delays_cs(&self) -> Vec<u32> {
        self.delays_cs.clone()
    }

    /// Copies the RGBA pixels after resizing and before any other change.
    #[wasm_bindgen(js_name = resizedSource)]
    pub fn resized_source(&self, recipe: &str) -> Result<Vec<u8>> {
        let recipe = core::Recipe::from_json(recipe).map_err(js_error)?;
        let image = self.engine.resized_source(&recipe).map_err(js_error)?;
        Ok(image.rgba().to_vec())
    }

    /// Switches to a recipe, given as JSON. `frame` is the position in a batch.
    /// Returns whether the image is converted to grayscale. If the recipe is
    /// not valid, the engine keeps the one it had.
    pub fn begin(&mut self, recipe: &str, frame: u32) -> Result<bool> {
        let recipe = core::Recipe::from_json(recipe).map_err(js_error)?;
        self.engine.begin(&recipe, frame).map_err(js_error)?;
        self.rows.clear();
        Ok(recipe.grayscale_active())
    }

    /// Does a short piece of work, of about `max_pixels` where possible.
    /// Returns whether the image is finished.
    pub fn step(&mut self, max_pixels: usize) -> bool {
        self.engine.step(max_pixels, &mut self.rows);
        self.engine.is_finished()
    }

    /// Takes the RGBA pixels of the rows finished since the last call. Rows
    /// come in order.
    #[wasm_bindgen(js_name = takeRows)]
    pub fn take_rows(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.rows)
    }

    /// Forgets the rows finished since the last call.
    #[wasm_bindgen(js_name = dropRows)]
    pub fn drop_rows(&mut self) {
        self.rows.clear();
    }

    /// Width of the output before upscaling.
    #[wasm_bindgen(getter, js_name = outputWidth)]
    pub fn output_width(&self) -> usize {
        self.engine.output_size().map_or(0, |s| s.0)
    }

    /// Height of the output before upscaling.
    #[wasm_bindgen(getter, js_name = outputHeight)]
    pub fn output_height(&self) -> usize {
        self.engine.output_size().map_or(0, |s| s.1)
    }

    /// The colors used for dithering, with 3 bytes each. Empty until known.
    pub fn palette(&self) -> Vec<u8> {
        self.engine
            .palette()
            .unwrap_or_default()
            .as_flattened()
            .to_vec()
    }

    /// Copies the finished image.
    pub fn rendered(&mut self) -> Rendered {
        Rendered(self.export(Clone::clone))
    }

    /// Writes the finished image as PNG. `compression` is `default`, `none`,
    /// `fast`, or `best`.
    pub fn png(&mut self, upscale: u32, compression: &str) -> Result<Vec<u8>> {
        self.export(|r| r.to_png(upscale, png_compression(compression)))
            .map_err(js_error)
    }

    /// Writes the finished image as a GIF with one frame.
    pub fn gif(&mut self, upscale: u32) -> Result<Vec<u8>> {
        self.export(|r| r.to_gif(upscale)).map_err(js_error)
    }
}

fn png_compression(name: &str) -> core::PngCompression {
    match name {
        "none" => core::PngCompression::None,
        "fast" => core::PngCompression::Fast,
        "best" => core::PngCompression::Best,
        _ => core::PngCompression::Default,
    }
}

/// A finished image as palette indices. It can be taken apart to send it to
/// another worker.
#[wasm_bindgen]
pub struct Rendered(core::Rendered);

#[wasm_bindgen]
impl Rendered {
    /// Puts together an image that was taken apart. `alpha` is empty if every
    /// pixel is opaque, and `colors` has 4 bytes each.
    #[wasm_bindgen(constructor)]
    pub fn new(width: usize, indices: Vec<u8>, alpha: Vec<u8>, colors: &[u8]) -> Self {
        let height = indices.len() / width;
        let alpha = (!alpha.is_empty()).then_some(alpha);
        let colors = colors.as_chunks().0.to_vec();
        Self(core::Rendered::from_parts(
            width, height, indices, alpha, colors,
        ))
    }

    /// Width before upscaling.
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> usize {
        self.0.width()
    }

    /// One byte for each pixel.
    pub fn indices(&self) -> Vec<u8> {
        self.0.indices().to_vec()
    }

    /// One byte for each pixel, or empty if all are opaque.
    pub fn alpha(&self) -> Vec<u8> {
        self.0.alpha().unwrap_or_default().to_vec()
    }

    /// 4 bytes for each color.
    pub fn colors(&self) -> Vec<u8> {
        self.0.colors().as_flattened().to_vec()
    }

    /// The finished RGBA pixels before upscaling.
    pub fn rgba(&self) -> Vec<u8> {
        self.0.rgba()
    }

    /// Writes a PNG file. `compression` is `default`, `none`, `fast`, or `best`.
    pub fn png(&self, upscale: u32, compression: &str) -> Result<Vec<u8>> {
        self.0
            .to_png(upscale, png_compression(compression))
            .map_err(js_error)
    }

    /// Writes a GIF file with one frame.
    pub fn gif(&self, upscale: u32) -> Result<Vec<u8>> {
        self.0.to_gif(upscale).map_err(js_error)
    }
}

/// Reads the frames of a GIF in order.
#[wasm_bindgen]
pub struct AnimationReader {
    frames: Box<dyn Iterator<Item = std::result::Result<core::AnimationFrame, core::Error>>>,
}

#[wasm_bindgen]
impl AnimationReader {
    /// Starts before the first frame.
    #[wasm_bindgen(constructor)]
    pub fn new(file: Vec<u8>) -> Result<Self> {
        let frames = Box::new(core::decode_animation(file).map_err(js_error)?);
        Ok(Self { frames })
    }

    /// Goes to the next frame without opening it.
    pub fn skip(&mut self) -> Result<()> {
        self.next_frame().map(|_| ())
    }

    /// Opens the next frame.
    pub fn open(&mut self) -> Result<Engine> {
        Ok(Engine::new(self.next_frame()?.image, Vec::new()))
    }

    fn next_frame(&mut self) -> Result<core::AnimationFrame> {
        let missing = || core::Error::new(core::ErrorCode::DecodeFailed, "This frame is missing.");
        self.frames
            .next()
            .unwrap_or_else(|| Err(missing()))
            .map_err(js_error)
    }
}

/// Writes an animated GIF one frame at a time.
#[wasm_bindgen]
pub struct AnimationWriter(core::AnimationWriter);

#[wasm_bindgen]
impl AnimationWriter {
    /// Starts an animation, which is played `plays` times, or forever if 0.
    /// Delays are in hundredths of a second.
    #[wasm_bindgen(constructor)]
    pub fn new(first: &Rendered, delay_cs: u16, plays: u16, upscale: u32) -> Result<Self> {
        core::AnimationWriter::new(&first.0, delay_cs, plays, upscale)
            .map(Self)
            .map_err(js_error)
    }

    /// Adds a frame, which must have the same size as the first.
    pub fn push(&mut self, frame: &Rendered, delay_cs: u16) -> Result<()> {
        self.0.push(&frame.0, delay_cs).map_err(js_error)
    }

    /// Completes the file.
    pub fn finish(self) -> Vec<u8> {
        self.0.finish()
    }
}

/// GIF delay for a frame rate, in hundredths of a second.
#[wasm_bindgen(js_name = frameDelay)]
pub fn frame_delay(fps: f64) -> Result<u16> {
    core::frame_delay(fps).map_err(js_error)
}

/// The checksum used in ZIP files.
#[wasm_bindgen]
pub fn crc32(bytes: &[u8]) -> u32 {
    crc32fast::hash(bytes)
}

/// The default recipe as JSON.
#[wasm_bindgen(js_name = defaultRecipe)]
pub fn default_recipe() -> String {
    core::Recipe::default().to_json()
}

/// What a recipe does to an image of a certain size.
#[wasm_bindgen]
pub struct Checked {
    /// Width before upscaling.
    pub width: usize,
    /// Height before upscaling.
    pub height: usize,
    /// Whether the image is converted to grayscale.
    pub grayscale: bool,
}

/// Checks a recipe for an image of the given size.
#[wasm_bindgen(js_name = checkRecipe)]
pub fn check_recipe(recipe: &str, width: usize, height: usize) -> Result<Checked> {
    let recipe = core::Recipe::from_json(recipe).map_err(js_error)?;
    let (width, height) = recipe.output_size(width, height).map_err(js_error)?;
    Ok(Checked {
        width,
        height,
        grayscale: recipe.grayscale_active(),
    })
}

/// Reads colors typed by the user. Returns 4 bytes for each.
#[wasm_bindgen(js_name = parsePalette)]
pub fn parse_palette(text: &str, allow_alpha: bool) -> Result<Vec<u8>> {
    let colors = core::parse_palette(text, allow_alpha).map_err(js_error)?;
    Ok(colors.into_flattened())
}

/// Checks a matrix typed by the user. `kind` is `ordered` or `diffusion`.
#[wasm_bindgen(js_name = checkMatrix)]
pub fn check_matrix(kind: &str, json: &str) -> Result<()> {
    match kind {
        "ordered" => core::OrderedMatrix::from_json(json).map(|_| ()),
        _ => core::DiffusionMatrix::from_json(json).map(|_| ()),
    }
    .map_err(js_error)
}

/// Every built-in matrix with its values, as JSON.
#[wasm_bindgen(js_name = builtInMatrices)]
pub fn built_in_matrices() -> String {
    let ordered = core::matrices::ORDERED.iter();
    let diffusion = core::matrices::DIFFUSION.iter();
    serde_json::json!({
        "ordered": ordered
            .map(|t| serde_json::json!({ "id": t.id, "matrix": t.rows, "max": t.max }))
            .collect::<Vec<_>>(),
        "diffusion": diffusion
            .map(|t| serde_json::json!({ "id": t.id, "matrix": t.rows, "divisor": t.divisor }))
            .collect::<Vec<_>>(),
    })
    .to_string()
}

/// Throws if an image would be too large.
#[wasm_bindgen(js_name = checkSize)]
pub fn check_size(width: usize, height: usize) -> Result<()> {
    core::check_size(width, height).map_err(js_error)
}
