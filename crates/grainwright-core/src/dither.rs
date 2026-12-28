// SPDX-License-Identifier: MPL-2.0
//
// Ported from https://github.com/makew0rld/dither (dither.go and
// pixelmappers.go, commit 6055917). This Source Code Form is subject to the
// terms of the Mozilla Public License, v. 2.0. See LICENSES/MPL-2.0.txt.

use crate::color::{Nearest, linear_table, round_clamp};
use crate::{DiffusionMatrix, Error, Method, OrderedMatrix, Palette, RandomRange};

/// A validated method and palette, prepared for dithering any image.
#[derive(Debug, Clone)]
pub struct Plan {
    palette: Palette,
    kernel: Kernel,
    /// Whether the image and palette are both gray, so that one channel is
    /// enough. All three would go through identical steps.
    gray: bool,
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
    /// Set `grayscale` if the image was converted to grayscale. The red, green,
    /// and blue of every pixel must then be equal. Uniform random noise is also
    /// the same in all channels.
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
        let gray = grayscale && palette.gray_table().is_some();
        Ok(Self {
            palette,
            kernel,
            gray,
        })
    }

    /// How many rows after the current one must be ready in the image before a
    /// row can be dithered.
    pub(crate) fn rows_ahead(&self) -> usize {
        match &self.kernel {
            Kernel::Diffusion { height, .. } => height - 1,
            _ => 0,
        }
    }

    /// Starts dithering an image of the given size.
    ///
    /// # Panics
    ///
    /// If either side is 0.
    pub fn start(&self, width: usize, height: usize) -> Job {
        assert!(width > 0 && height > 0, "the image is empty");
        let window = match &self.kernel {
            Kernel::Diffusion {
                targets,
                height: rows,
                ..
            } if self.gray => Window::Gray(Rows::new(targets, *rows, width)),
            Kernel::Diffusion {
                targets,
                height: rows,
                ..
            } => Window::Color(Rows::new(targets, *rows, width)),
            _ => Window::None,
        };
        Job {
            plan: self.clone(),
            width,
            height,
            next: 0,
            window,
            nearest: Nearest::new(&self.palette),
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
fn add_noise(value: f32, u: f32, (min, max): (f32, f32)) -> u16 {
    round_clamp(value + 65535.0 * (u * (max - min) + min)) as u16
}

#[inline]
fn linearize(pixel: &[u8; 4], table: &[u16; 256]) -> [u16; 3] {
    [0, 1, 2].map(|c| table[usize::from(pixel[c])])
}

/// Dithering in progress. It can stop after any row, so a caller can check for
/// newer work. Where it stops never changes the result.
#[derive(Debug)]
pub struct Job {
    plan: Plan,
    width: usize,
    height: usize,
    next: usize,
    window: Window,
    nearest: Nearest,
}

impl Job {
    /// Dithers up to `max_rows` more rows and returns the range that was done,
    /// which is empty once the image is finished.
    ///
    /// Pass the same image and output on every call. Rows of the image that are
    /// not needed yet may still change, see [`Plan::rows_ahead`].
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
        let nearest = &mut self.nearest;
        let table = linear_table();
        let pixels = source.as_chunks::<4>().0[y * self.width..][..self.width].iter();
        match &self.plan.kernel {
            &Kernel::GrayNoise { seed, limits } => {
                for (x, (pixel, out)) in pixels.zip(out).enumerate() {
                    let [r, g, b] = linearize(pixel, table).map(u32::from);
                    let gray = (13933 * r + 46871 * g + 4732 * b + 32768) >> 16;
                    let noisy = add_noise(gray as f32, random(seed, x, y, 0), limits);
                    *out = nearest.find([noisy; 3]);
                }
            }
            &Kernel::RgbNoise { seed, limits } => {
                for (x, (pixel, out)) in pixels.zip(out).enumerate() {
                    let color = linearize(pixel, table).map(f32::from);
                    *out = nearest.find(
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
                let pixels = pixels.zip(out).zip(offsets);
                match palette.gray_table().filter(|_| self.plan.gray) {
                    Some(closest) => {
                        for ((pixel, out), offset) in pixels {
                            let value = f32::from(table[usize::from(pixel[0])]);
                            *out = closest[usize::from(round_clamp(value + offset) as u16)];
                        }
                    }
                    None => {
                        for ((pixel, out), offset) in pixels {
                            let color = linearize(pixel, table);
                            *out = nearest
                                .find(color.map(|v| round_clamp(f32::from(v) + offset) as u16));
                        }
                    }
                }
            }
            Kernel::Diffusion {
                targets,
                serpentine,
                ..
            } => {
                let reverse = *serpentine && y % 2 == 0;
                match &mut self.window {
                    Window::Gray(rows) => {
                        rows.fill(y, self.height, source, |p| {
                            [f32::from(table[usize::from(p[0])])]
                        });
                        if let Some(step) = palette.gray_step() {
                            // The most common case. Indexing by the comparison
                            // avoids a branch that cannot be predicted.
                            rows.diffuse(targets, y, reverse, out, |[v]| {
                                let (index, value) = step.colors[usize::from(v >= step.threshold)];
                                (index, [value])
                            });
                            return;
                        }
                        let closest = palette.gray_table().expect("the plan is gray");
                        rows.diffuse(targets, y, reverse, out, |[v]| {
                            let index = closest[usize::from(v as u16)];
                            (index, [f32::from(palette.linear(index)[0])])
                        });
                    }
                    Window::Color(rows) => {
                        rows.fill(y, self.height, source, |p| {
                            linearize(p, table).map(f32::from)
                        });
                        rows.diffuse(targets, y, reverse, out, |color| {
                            let index = nearest.find(color.map(|v| v as u16));
                            (index, palette.linear(index).map(f32::from))
                        });
                    }
                    Window::None => unreachable!("diffusion always has a window"),
                }
            }
        }
    }
}

/// Rows of linear pixels that can still receive error.
#[derive(Debug)]
enum Window {
    None,
    Gray(Rows<1>),
    Color(Rows<3>),
}

/// Image row `y` is stored at `y % count`. Each row has a margin on both sides,
/// so error that leaves the image needs no check: it lands there, or in a row
/// that is overwritten before it is read.
#[derive(Debug)]
struct Rows<const N: usize> {
    /// Whole numbers from 0 to 65535.
    data: Vec<[f32; N]>,
    count: usize,
    width: usize,
    margin: usize,
}

impl<const N: usize> Rows<N> {
    fn new(targets: &[Target], count: usize, width: usize) -> Self {
        let margin = targets
            .iter()
            .map(|t| t.dx.unsigned_abs())
            .max()
            .unwrap_or(0);
        Self {
            data: vec![[0.0; N]; (width + 2 * margin) * count],
            count,
            width,
            margin,
        }
    }

    /// Where the pixels of image row `y` start.
    fn start(&self, y: usize) -> usize {
        (y % self.count) * (self.width + 2 * self.margin) + self.margin
    }

    /// Loads the rows needed for row `y`. The first row fills the window, and
    /// later ones each add one at the bottom.
    fn fill(
        &mut self,
        y: usize,
        image_height: usize,
        source: &[u8],
        convert: impl Fn(&[u8; 4]) -> [f32; N],
    ) {
        let first = if y == 0 { 0 } else { y + self.count - 1 };
        for row in first..image_height.min(y + self.count) {
            let start = self.start(row);
            let pixels = &source.as_chunks::<4>().0[row * self.width..][..self.width];
            for (value, pixel) in self.data[start..][..self.width].iter_mut().zip(pixels) {
                *value = convert(pixel);
            }
        }
    }

    /// Dithers row `y`. `closest` returns the index and value of a color.
    fn diffuse(
        &mut self,
        targets: &[Target],
        y: usize,
        reverse: bool,
        out: &mut [u8],
        mut closest: impl FnMut([f32; N]) -> (u8, [f32; N]),
    ) {
        // Resolve rows and direction once, so the pixel loop does no division.
        let targets: Vec<(isize, f32)> = targets
            .iter()
            .map(|t| {
                let dx = if reverse { -t.dx } else { t.dx };
                (self.start(y + t.dy) as isize + dx, t.weight)
            })
            .collect();
        let current = self.start(y);

        for i in 0..self.width {
            let x = if reverse { self.width - 1 - i } else { i };
            let old = self.data[current + x];
            let (index, new) = closest(old);
            out[x] = index;

            let error: [f32; N] = std::array::from_fn(|c| old[c] - new[c]);
            for &(start, weight) in &targets {
                // Rounded after every addition, as upstream does.
                let value = &mut self.data[x.wrapping_add_signed(start)];
                *value = std::array::from_fn(|c| round_clamp(value[c] + error[c] * weight));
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
