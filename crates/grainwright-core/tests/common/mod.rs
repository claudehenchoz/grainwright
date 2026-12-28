// SPDX-License-Identifier: GPL-3.0-or-later

// Each test file is compiled with its own copy and uses only parts of it.
#![allow(dead_code)]

use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};

use grainwright_core::{Method, Palette, Plan, Rgba, composite};

pub fn fixture(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(path)
}

pub struct Image {
    pub width: usize,
    pub height: usize,
    pub rgba: Vec<u8>,
}

/// Reads any PNG as 8-bit RGBA.
pub fn read_png(path: &Path) -> Image {
    let file = File::open(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut decoder = png::Decoder::new(BufReader::new(file));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().unwrap();
    let mut data = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut data).unwrap();
    data.truncate(info.buffer_size());
    let rgba = match info.color_type {
        png::ColorType::Rgba => data,
        png::ColorType::Rgb => data
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|&[r, g, b]| [r, g, b, 255])
            .collect(),
        png::ColorType::Grayscale => data.iter().flat_map(|&v| [v, v, v, 255]).collect(),
        other => panic!("{}: unexpected color type {other:?}", path.display()),
    };
    Image {
        width: info.width as usize,
        height: info.height as usize,
        rgba,
    }
}

pub fn render(
    image: &Image,
    palette: &Palette,
    recolor: Option<&[Rgba]>,
    method: &Method,
    strength: f32,
) -> Vec<u8> {
    let plan = Plan::new(palette.clone(), method, strength, palette.is_gray()).unwrap();
    let indices = plan.dither(&image.rgba, image.width, image.height);
    let own: Vec<Rgba> = palette
        .colors()
        .iter()
        .map(|&[r, g, b]| [r, g, b, 255])
        .collect();
    let mut out = vec![0; image.rgba.len()];
    composite(&indices, &image.rgba, recolor.unwrap_or(&own), &mut out);
    out
}

/// Describes the first difference, or returns `None` if the images match.
///
/// Alpha must always match. Colors must match where the expected pixel is
/// opaque, because upstream rounds the color of transparent ones.
pub fn difference(width: usize, actual: &[u8], expected: &[u8]) -> Option<String> {
    if actual.len() != expected.len() {
        return Some(format!(
            "{} bytes instead of {}",
            actual.len(),
            expected.len()
        ));
    }
    let differs = |(a, e): (&[u8; 4], &[u8; 4])| a[3] != e[3] || (e[3] == 255 && a != e);
    let pairs = || actual.as_chunks().0.iter().zip(expected.as_chunks().0);
    let first = pairs().position(differs)?;
    let count = pairs().filter(|&p| differs(p)).count();
    let (a, e) = pairs().nth(first).unwrap();
    Some(format!(
        "{count} pixels differ, first at {},{}: got {a:?}, expected {e:?}",
        first % width,
        first / width
    ))
}
