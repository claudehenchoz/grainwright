// SPDX-License-Identifier: GPL-3.0-or-later
//
// Grayscale, saturation, contrast, brightness, and resizing are ported from
// https://github.com/disintegration/imaging v1.6.2, under the MIT license. See
// THIRD_PARTY.md.

use crate::{Image, Recipe};

/// Adds 0.5, truncates, and limits to a byte.
fn clamp8(v: f64) -> u8 {
    // The cast truncates and limits.
    (v + 0.5) as u8
}

/// The settings for stages 2 to 5, which change each pixel on its own.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Adjustments {
    grayscale: bool,
    saturation: f64,
    contrast: f64,
    brightness: f64,
}

impl Adjustments {
    pub(crate) fn new(recipe: &Recipe) -> Self {
        let grayscale = recipe.grayscale_active();
        Self {
            grayscale,
            // Removing all saturation is done by the grayscale stage. Gray
            // pixels have no saturation to change.
            saturation: if grayscale { 0.0 } else { recipe.saturation },
            contrast: recipe.contrast,
            brightness: recipe.brightness,
        }
    }

    /// Whether these settings change nothing.
    pub(crate) fn is_neutral(&self) -> bool {
        !self.grayscale && self.saturation == 0.0 && self.contrast == 0.0 && self.brightness == 0.0
    }

    pub(crate) fn apply(&self, pixels: &mut [[u8; 4]]) {
        if self.grayscale {
            grayscale(pixels);
        }
        if self.saturation != 0.0 {
            saturation(pixels, self.saturation);
        }
        if self.contrast != 0.0 {
            contrast(pixels, self.contrast);
        }
        if self.brightness != 0.0 {
            brightness(pixels, self.brightness);
        }
    }
}

fn grayscale(pixels: &mut [[u8; 4]]) {
    for [r, g, b, _] in pixels {
        let y = 0.299 * f64::from(*r) + 0.587 * f64::from(*g) + 0.114 * f64::from(*b);
        let y = clamp8(y);
        (*r, *g, *b) = (y, y, y);
    }
}

/// `percent` is from -100 to 100.
fn saturation(pixels: &mut [[u8; 4]], percent: f64) {
    let multiplier = 1.0 + percent / 100.0;
    for [r, g, b, _] in pixels {
        let (h, s, l) = rgb_to_hsl(*r, *g, *b);
        [*r, *g, *b] = hsl_to_rgb(h, (s * multiplier).min(1.0), l);
    }
}

/// `percent` is from -100 to 100.
fn contrast(pixels: &mut [[u8; 4]], percent: f64) {
    let v = (100.0 + percent) / 100.0;
    apply_table(pixels, |i| {
        if v < 2.0 {
            let slope = if v <= 1.0 { v } else { 1.0 / (2.0 - v) };
            clamp8((0.5 + (i / 255.0 - 0.5) * slope) * 255.0)
        } else if i < 128.0 {
            0
        } else {
            255
        }
    });
}

/// `percent` is from -100 to 100.
fn brightness(pixels: &mut [[u8; 4]], percent: f64) {
    let shift = 255.0 * percent / 100.0;
    apply_table(pixels, |i| clamp8(i + shift));
}

fn apply_table(pixels: &mut [[u8; 4]], f: impl Fn(f64) -> u8) {
    let table: [u8; 256] = std::array::from_fn(|i| f(i as f64));
    for [r, g, b, _] in pixels {
        for v in [r, g, b] {
            *v = table[usize::from(*v)];
        }
    }
}

fn rgb_to_hsl(r: u8, g: u8, b: u8) -> (f64, f64, f64) {
    let [rr, gg, bb] = [r, g, b].map(|v| f64::from(v) / 255.0);
    let max = rr.max(gg.max(bb));
    let min = rr.min(gg.min(bb));
    let l = (max + min) / 2.0;
    if r == g && g == b {
        return (0.0, 0.0, l);
    }
    let d = max - min;
    let s = if l > 0.5 {
        d / (2.0 - max - min)
    } else {
        d / (max + min)
    };
    let h = if r >= g && r >= b {
        (gg - bb) / d + if g < b { 6.0 } else { 0.0 }
    } else if g >= b {
        (bb - rr) / d + 2.0
    } else {
        (rr - gg) / d + 4.0
    };
    (h / 6.0, s, l)
}

fn hsl_to_rgb(h: f64, s: f64, l: f64) -> [u8; 3] {
    if s == 0.0 {
        return [clamp8(l * 255.0); 3];
    }
    let q = if l < 0.5 {
        l * (1.0 + s)
    } else {
        l + s - l * s
    };
    let p = 2.0 * l - q;
    [h + 1.0 / 3.0, h, h - 1.0 / 3.0].map(|t| clamp8(hue_to_rgb(p, q, t) * 255.0))
}

fn hue_to_rgb(p: f64, q: f64, mut t: f64) -> f64 {
    if t < 0.0 {
        t += 1.0;
    }
    if t > 1.0 {
        t -= 1.0;
    }
    if t < 1.0 / 6.0 {
        p + (q - p) * 6.0 * t
    } else if t < 1.0 / 2.0 {
        q
    } else if t < 2.0 / 3.0 {
        p + (q - p) * (2.0 / 3.0 - t) * 6.0
    } else {
        p
    }
}

/// Resizes with a box filter: horizontally, then vertically.
///
/// The caller must have checked the new size.
pub(crate) fn resize(image: &Image, width: usize, height: usize) -> Image {
    let new = |width: usize, height: usize| Image {
        width,
        height,
        rgba: vec![0; width * height * 4],
    };
    let mut current = std::borrow::Cow::Borrowed(image);

    if width != current.width {
        let weights = box_weights(width, current.width);
        let mut out = new(width, current.height);
        let rows = current.pixels().chunks_exact(current.width);
        for (row, out) in rows.zip(out.pixels_mut().chunks_exact_mut(width)) {
            for (out, weights) in out.iter_mut().zip(&weights) {
                let mut sum = [0.0; 4];
                for (pixel, &weight) in row[weights.start..].iter().zip(&weights.values) {
                    add_weighted(&mut sum, pixel, weight);
                }
                *out = finish(sum);
            }
        }
        current = std::borrow::Cow::Owned(out);
    }

    if height != current.height {
        let mut out = new(width, height);
        let mut sums = vec![[0.0; 4]; width];
        let weights = box_weights(height, current.height);
        for (out, weights) in out.pixels_mut().chunks_exact_mut(width).zip(&weights) {
            sums.fill([0.0; 4]);
            let rows = current.pixels()[weights.start * width..].chunks_exact(width);
            for (row, &weight) in rows.zip(&weights.values) {
                for (sum, pixel) in sums.iter_mut().zip(row) {
                    add_weighted(sum, pixel, weight);
                }
            }
            for (out, &sum) in out.iter_mut().zip(&sums) {
                *out = finish(sum);
            }
        }
        current = std::borrow::Cow::Owned(out);
    }
    current.into_owned()
}

fn add_weighted(sum: &mut [f64; 4], pixel: &[u8; 4], weight: f64) {
    let alpha = f64::from(pixel[3]) * weight;
    for c in 0..3 {
        sum[c] += f64::from(pixel[c]) * alpha;
    }
    sum[3] += alpha;
}

fn finish([r, g, b, a]: [f64; 4]) -> [u8; 4] {
    if a == 0.0 {
        return [0; 4];
    }
    let inverse = 1.0 / a;
    [
        clamp8(r * inverse),
        clamp8(g * inverse),
        clamp8(b * inverse),
        clamp8(a),
    ]
}

struct Weights {
    start: usize,
    values: Vec<f64>,
}

/// Which old pixels make up each new one.
fn box_weights(new: usize, old: usize) -> Vec<Weights> {
    let ratio = old as f64 / new as f64;
    let scale = ratio.max(1.0);
    let radius = (scale * 0.5).ceil();
    (0..new)
        .map(|v| {
            let center = (v as f64 + 0.5) * ratio - 0.5;
            let first = (center - radius).ceil().max(0.0) as usize;
            let last = ((center + radius).floor() as usize).min(old - 1);
            let inside = |u: &usize| ((*u as f64 - center) / scale).abs() <= 0.5;
            let covered: Vec<usize> = (first..=last).filter(inside).collect();
            // A box always covers at least one pixel center.
            let weight = 1.0 / covered.len() as f64;
            Weights {
                start: covered[0],
                values: vec![weight; covered.len()],
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image(pixels: &[[u8; 4]]) -> Image {
        Image::new(pixels.len(), 1, pixels.concat()).unwrap()
    }

    #[test]
    fn neutral_settings_change_nothing() {
        let original = image(&[[0, 10, 200, 255], [255, 255, 255, 3], [90, 91, 92, 0]]);
        for f in [saturation, contrast, brightness] {
            let mut copy = original.clone();
            f(copy.pixels_mut(), 0.0);
            assert_eq!(copy, original);
        }
    }

    #[test]
    fn extreme_contrast() {
        let mut a = image(&[[127, 128, 0, 9]]);
        contrast(a.pixels_mut(), 100.0);
        assert_eq!(a.pixels(), [[0, 255, 0, 9]]);
        contrast(a.pixels_mut(), -100.0);
        assert_eq!(a.pixels(), [[128, 128, 128, 9]]);
    }

    #[test]
    fn transparent_pixels_do_not_tint_a_resized_image() {
        let small = resize(&image(&[[200, 0, 0, 255], [0, 255, 0, 0]]), 1, 1);
        assert_eq!(small.pixels(), [[200, 0, 0, 128]]);
    }

    #[test]
    fn every_size_is_covered() {
        for old in 1..40 {
            for new in 1..90 {
                for w in box_weights(new, old) {
                    assert!(w.start + w.values.len() <= old);
                }
            }
        }
    }
}
