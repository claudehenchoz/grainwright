// SPDX-License-Identifier: GPL-3.0-or-later

//! Image dithering engine for Grainwright. It has no browser dependencies.
//!
//! Images are 8-bit, non-premultiplied sRGB RGBA. See SPEC.md for the rules
//! that make the output match upstream pixel for pixel.

mod color;
mod composite;
mod dither;
mod error;
pub mod matrices;
mod method;

pub use color::{Palette, Rgb, Rgba};
pub use composite::composite;
pub use dither::{Job, Plan};
pub use error::{Error, ErrorCode};
pub use method::{DiffusionMatrix, Method, OrderedMatrix, RandomRange};
