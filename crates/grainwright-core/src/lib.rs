// SPDX-License-Identifier: GPL-3.0-or-later

//! Image dithering engine for Grainwright. It has no browser dependencies.
//!
//! Images are 8-bit, non-premultiplied sRGB RGBA. See SPEC.md for the rules
//! that make the output match upstream pixel for pixel.

mod adjust;
mod color;
mod composite;
mod decode;
mod dither;
mod encode;
mod engine;
mod error;
mod image;
pub mod matrices;
mod method;
mod names;
mod parse;
mod recipe;
mod standout;

pub use color::{Palette, Rgb, Rgba};
pub use composite::composite;
pub use decode::{AnimationFrame, Decoded, decode, decode_animation};
pub use dither::{Job, Plan};
pub use encode::{AnimationWriter, PngCompression, frame_delay};
pub use engine::Engine;
pub use error::{Error, ErrorCode};
pub use image::{Image, check_size};
pub use method::{DiffusionMatrix, Method, OrderedMatrix, RandomRange};
pub use parse::parse_palette;
pub use recipe::{
    DiffusionChoice, MethodSettings, OrderedChoice, PaletteSource, RangeSettings, Recipe, Rendered,
    Resize,
};
