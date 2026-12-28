// SPDX-License-Identifier: MPL-2.0
//
// Ported from https://github.com/makew0rld/dither (dither.go and
// pixelmappers.go, commit 6055917). This Source Code Form is subject to the
// terms of the Mozilla Public License, v. 2.0. See LICENSES/MPL-2.0.txt.

use crate::color::{Linear, linear_table, round_clamp};
use crate::{DiffusionMatrix, Error, Method, OrderedMatrix, Palette, RandomRange};

/// A validated method and palette, prepared for dithering any image.
#[derive(Debug, Clone)]
pub struct Plan {
    palette: Palette,
    kernel: Kernel,
}

#[derive(Debug, Clone)]
enum Kernel {
    /// One noise value shared by all channels of a linear gray.
    GrayNoise {
        seed: u32,
        limits: (f32, f32),
    },
    RgbNoise {
        seed: u32,
        limits: [(f32, f32); 3],
    },
    Ordered {
        width: usize,
        height: usize,
        offsets: Vec<f32>,
    },
    Diffusion {
        targets: Vec<Target>,
        height: usize,
        serpentine: bool,
    },
}

/// Where a share of the error goes, relative to the current pixel.
#[derive(Debug, Clone, Copy)]
struct Target {
    dx: isize,
    dy: usize,
    weight: f32,
}

impl Plan {
    /// Prepares a method.
    ///
    /// `grayscale` says whether the image was converted to grayscale, which
    /// makes uniform random noise the same in all channels.
    pub fn new(
        palette: Palette,
        method: &Method,
        strength: f32,
        grayscale: bool,
    ) -> Result<Self, Error> {
        if !strength.is_finite() {
            return Err(Error::recipe(
                "strength",
                "Strength must be a finite number.",
            ));
        }
        let kernel = match method {
            Method::Random { seed, range } => noise(*seed, *range, grayscale)?,
            Method::Ordered(matrix) => ordered(matrix, strength),
            Method::Diffusion { matrix, serpentine } => diffusion(matrix, strength, *serpentine),
        };
        Ok(Self { palette, kernel })
    }

    /// Starts dithering an image of the given size.
    ///
    /// # Panics
    ///
    /// If either side is 0.
    pub fn start(&self, width: usize, height: usize) -> Job<'_> {
        assert!(width > 0 && height > 0, "the image is empty");
        let rows = match self.kernel {
            Kernel::Diffusion { height, .. } => height,
            _ => 0,
        };
        Job {
            plan: self,
            width,
            height,
            next: 0,
            rows: vec![[0; 3]; rows * width],
        }
    }

    /// Dithers a whole RGBA image and returns one palette index per pixel.
    ///
    /// # Panics
    ///
    /// If a side is 0 or `source` does not have `width * height * 4` bytes.
    pub fn dither(&self, source: &[u8], width: usize, height: usize) -> Vec<u8> {
        let mut out = vec![0; width * height];
        self.start(width, height).step(source, &mut out, height);
        out
    }
}

fn noise(seed: u32, range: RandomRange, grayscale: bool) -> Result<Kernel, Error> {
    let kernel = match range {
        RandomRange::Uniform { min, max } if grayscale => Kernel::GrayNoise {
            seed,
            limits: (min, max),
        },
        RandomRange::Uniform { min, max } => Kernel::RgbNoise {
            seed,
            limits: [(min, max); 3],
        },
        RandomRange::Rgb(limits) => Kernel::RgbNoise { seed, limits },
    };
    let limits = match &kernel {
        Kernel::GrayNoise { limits, .. } => std::slice::from_ref(limits),
        Kernel::RgbNoise { limits, .. } => limits.as_slice(),
        _ => &[],
    };
    if limits
        .iter()
        .any(|(min, max)| !min.is_finite() || !max.is_finite())
    {
        return Err(Error::recipe(
            "method",
            "Noise limits must be finite numbers.",
        ));
    }
    Ok(kernel)
}

fn ordered(matrix: &OrderedMatrix, strength: f32) -> Kernel {
    let scale = 65535.0 * strength;
    let max = matrix.max as f32;
    // The next f32 above 0.5. A plain 0.5 would dither pure black.
    let offset = |cell: u32| scale * ((u64::from(cell) + 1) as f32 / max - 0.500_000_06);
    Kernel::Ordered {
        width: matrix.width,
        height: matrix.height,
        offsets: matrix.cells.iter().map(|&c| offset(c)).collect(),
    }
}

fn diffusion(matrix: &DiffusionMatrix, strength: f32, serpentine: bool) -> Kernel {
    let current = matrix.current_column();
    let targets = matrix
        .weights
        .iter()
        .enumerate()
        .map(|(i, w)| Target {
            dx: (i % matrix.width) as isize - current,
            dy: i / matrix.width,
            weight: w * strength,
        })
        .filter(|t| t.weight != 0.0)
        .collect();
    Kernel::Diffusion {
        targets,
        height: matrix.height,
        serpentine,
    }
}

/// A random value in 0..1 that depends only on its arguments (SplitMix64).
#[inline]
fn random(seed: u32, x: usize, y: usize, channel: u64) -> f32 {
    let key = ((y as u64) << 34) | ((x as u64) << 2) | channel;
    let mut z = u64::from(seed).wrapping_add(GOLDEN.wrapping_mul(key.wrapping_add(1)));
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^= z >> 31;
    (z >> 40) as f32 / 16_777_216.0
}
const GOLDEN: u64 = 0x9E37_79B9_7F4A_7C15;

#[inline]
fn add_noise(value: u16, u: f32, (min, max): (f32, f32)) -> u16 {
    round_clamp(f32::from(value) + 65535.0 * (u * (max - min) + min))
}

#[inline]
fn linearize(pixel: &[u8], table: &[u16; 256]) -> Linear {
    [0, 1, 2].map(|c| table[usize::from(pixel[c])])
}

/// Dithering in progress. It can stop after any row, so a caller can check for
/// newer work. Where it stops never changes the result.
#[derive(Debug)]
pub struct Job<'a> {
    plan: &'a Plan,
    width: usize,
    height: usize,
    next: usize,
    /// For diffusion: linear pixels with error added, for the current row and
    /// the ones the matrix reaches. Row `y` is stored at `y % matrix height`.
    rows: Vec<Linear>,
}

impl Job<'_> {
    /// Dithers up to `max_rows` more rows and returns the range that was done,
    /// which is empty once the image is finished.
    ///
    /// Pass the same image and output on every call.
    ///
    /// # Panics
    ///
    /// If a slice does not match the image size.
    pub fn step(
        &mut self,
        source: &[u8],
        out: &mut [u8],
        max_rows: usize,
    ) -> std::ops::Range<usize> {
        assert_eq!(source.len(), self.width * self.height * 4, "source size");
        assert_eq!(out.len(), self.width * self.height, "output size");
        let start = self.next;
        let end = self.height.min(start.saturating_add(max_rows));
        for y in start..end {
            self.row(y, source, &mut out[y * self.width..][..self.width]);
        }
        self.next = end;
        start..end
    }

    /// Whether every row is done.
    pub fn is_finished(&self) -> bool {
        self.next == self.height
    }

    fn row(&mut self, y: usize, source: &[u8], out: &mut [u8]) {
        let palette = &self.plan.palette;
        let table = linear_table();
        let pixels = source[y * self.width * 4..][..self.width * 4].chunks_exact(4);
        match &self.plan.kernel {
            &Kernel::GrayNoise { seed, limits } => {
                for (x, (pixel, out)) in pixels.zip(out).enumerate() {
                    let [r, g, b] = linearize(pixel, table).map(u32::from);
                    let gray = ((13933 * r + 46871 * g + 4732 * b + 32768) >> 16) as u16;
                    *out = palette.closest([add_noise(gray, random(seed, x, y, 0), limits); 3]);
                }
            }
            &Kernel::RgbNoise { seed, limits } => {
                for (x, (pixel, out)) in pixels.zip(out).enumerate() {
                    let color = linearize(pixel, table);
                    *out = palette.closest(
                        [0, 1, 2]
                            .map(|c| add_noise(color[c], random(seed, x, y, c as u64), limits[c])),
                    );
                }
            }
            Kernel::Ordered {
                width,
                height,
                offsets,
            } => {
                let offsets = offsets[(y % height) * width..][..*width].iter().cycle();
                for ((pixel, out), offset) in pixels.zip(out).zip(offsets) {
                    let color = linearize(pixel, table);
                    *out = palette.closest(color.map(|v| round_clamp(f32::from(v) + offset)));
                }
            }
            Kernel::Diffusion {
                targets,
                height,
                serpentine,
            } => {
                diffuse_row(
                    palette,
                    targets,
                    Window {
                        rows: &mut self.rows,
                        count: *height,
                        width: self.width,
                    },
                    (y, self.height),
                    *serpentine && y % 2 == 0,
                    source,
                    out,
                );
            }
        }
    }
}

/// The rows of a diffusion job that can still receive error.
struct Window<'a> {
    rows: &'a mut [Linear],
    count: usize,
    width: usize,
}

impl Window<'_> {
    fn load(&mut self, y: usize, source: &[u8]) {
        let table = linear_table();
        let row = &mut self.rows[(y % self.count) * self.width..][..self.width];
        let pixels = source[y * self.width * 4..][..self.width * 4].chunks_exact(4);
        for (value, pixel) in row.iter_mut().zip(pixels) {
            *value = linearize(pixel, table);
        }
    }
}

fn diffuse_row(
    palette: &Palette,
    targets: &[Target],
    mut window: Window<'_>,
    (y, image_height): (usize, usize),
    reverse: bool,
    source: &[u8],
    out: &mut [u8],
) {
    let width = window.width;
    // The first row fills the window. Later rows each add one at the bottom.
    let first = if y == 0 { 0 } else { y + window.count - 1 };
    for row in first..image_height.min(y + window.count) {
        window.load(row, source);
    }

    // Resolve rows and direction once, so the pixel loop does no division.
    let row_start = |row: usize| (row % window.count) * width;
    let targets: Vec<(isize, usize, f32)> = targets
        .iter()
        .filter(|t| y + t.dy < image_height)
        .map(|t| {
            (
                if reverse { -t.dx } else { t.dx },
                row_start(y + t.dy),
                t.weight,
            )
        })
        .collect();
    let current = row_start(y);

    for i in 0..width {
        let x = if reverse { width - 1 - i } else { i };
        let old = window.rows[current + x];
        let index = palette.closest(old);
        out[x] = index;

        let new = palette.linear(index);
        let error = [0, 1, 2].map(|c| (i32::from(old[c]) - i32::from(new[c])) as f32);
        for &(dx, start, weight) in &targets {
            // A negative column wraps to a huge number and fails the check.
            let column = x.wrapping_add_signed(dx);
            if column < width {
                // Rounded after every addition, as upstream does.
                let value = &mut window.rows[start + column];
                for c in 0..3 {
                    value[c] = round_clamp(f32::from(value[c]) + error[c] * weight);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn random_matches_reference_splitmix64() {
        // The published generator with seed 0 starts with 0xE220A8397B1DCDAF.
        assert_eq!(random(0, 0, 0, 0), 0xE220A8 as f32 / 16_777_216.0);
    }
}
