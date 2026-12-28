// SPDX-License-Identifier: MPL-2.0
//
// Ported from https://github.com/makew0rld/dither (color_spaces.go and
// dither.go, commit 6055917). This Source Code Form is subject to the terms of
// the Mozilla Public License, v. 2.0. See LICENSES/MPL-2.0.txt.

use std::sync::LazyLock;

use crate::Error;

/// An opaque sRGB color.
pub type Rgb = [u8; 3];
/// An sRGB color with alpha that is not premultiplied.
pub type Rgba = [u8; 4];
/// A linear RGB color with 16 bits per channel.
pub(crate) type Linear = [u16; 3];

static LINEAR: LazyLock<[u16; 256]> = LazyLock::new(|| {
    std::array::from_fn(|i| {
        let v = i as f64 / 255.0;
        let linear = if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        };
        (linear * 65535.0).round_ties_even() as u16
    })
});

/// The sRGB to linear table, fetched once per loop instead of once per pixel.
pub(crate) fn linear_table() -> &'static [u16; 256] {
    &LINEAR
}

/// Limits to the 16-bit range and rounds ties to even. The result is a whole
/// number, kept as `f32` because the next step needs one.
#[inline]
pub(crate) fn round_clamp(v: f32) -> f32 {
    // Same result as `round_ties_even`, which is a slow library call on x86-64
    // without SSE4.1. At 2^23, an f32 has no room for a fraction, so the
    // addition rounds to an integer, with ties to even.
    const NO_FRACTION: f32 = 8_388_608.0;
    // Written so that NaN becomes 0.
    let v = if v > 0.0 { v } else { 0.0 };
    let v = if v < 65535.0 { v } else { 65535.0 };
    (v + NO_FRACTION) - NO_FRACTION
}

/// The colors a dithered image may use.
#[derive(Debug, Clone)]
pub struct Palette {
    colors: Vec<Rgb>,
    linear: Vec<Linear>,
    /// For gray palettes: the closest color to every linear gray.
    gray_table: Option<Vec<u8>>,
}

impl Palette {
    /// Creates a palette of 2 to 256 colors.
    pub fn new(colors: &[Rgb]) -> Result<Self, Error> {
        if !(2..=256).contains(&colors.len()) {
            return Err(Error::recipe(
                "palette",
                format!(
                    "A palette needs 2 to 256 colors, but this one has {}.",
                    colors.len()
                ),
            ));
        }
        let table = linear_table();
        let mut palette = Self {
            colors: colors.to_vec(),
            linear: colors
                .iter()
                .map(|c| c.map(|v| table[usize::from(v)]))
                .collect(),
            gray_table: None,
        };
        if palette.is_gray() {
            palette.gray_table = Some(palette.build_gray_table());
        }
        Ok(palette)
    }

    /// Finds the closest color for all 65,536 linear grays.
    ///
    /// With gray colors, distance grows with the difference in value, so only
    /// the neighbors on either side can win.
    fn build_gray_table(&self) -> Vec<u8> {
        let mut order: Vec<usize> = (0..self.linear.len()).collect();
        // A stable sort, so the first of several equal colors is the one kept.
        order.sort_by_key(|&i| self.linear[i][0]);
        order.dedup_by_key(|i| self.linear[*i][0]);

        let mut below = 0;
        (0..=u16::MAX)
            .map(|v| {
                while below + 1 < order.len() && self.linear[order[below + 1]][0] <= v {
                    below += 1;
                }
                let a = order[below];
                let Some(&b) = order.get(below + 1) else {
                    return a as u8;
                };
                let distance = |i: usize| distance([v; 3], self.linear[i]);
                let (da, db) = (distance(a), distance(b));
                (if da < db || (da == db && a < b) { a } else { b }) as u8
            })
            .collect()
    }

    /// The closest color to each linear gray, if every color is gray.
    pub(crate) fn gray_table(&self) -> Option<&[u8]> {
        self.gray_table.as_deref()
    }

    /// The colors, in the order given.
    pub fn colors(&self) -> &[Rgb] {
        &self.colors
    }

    /// Whether every color is a shade of gray.
    pub fn is_gray(&self) -> bool {
        self.colors.iter().all(|[r, g, b]| r == g && g == b)
    }

    #[inline]
    pub(crate) fn linear(&self, index: u8) -> Linear {
        self.linear[usize::from(index)]
    }

    /// For palettes of two different grays: the linear value where the second
    /// color takes over, and the index and value of each color.
    pub(crate) fn gray_step(&self) -> Option<GrayStep> {
        let table = self.gray_table()?;
        let (low, high) = (table[0], table[usize::from(u16::MAX)]);
        if self.colors.len() != 2 || low == high {
            return None;
        }
        Some(GrayStep {
            threshold: table.partition_point(|&i| i == low) as f32,
            colors: [low, high].map(|i| (i, f32::from(self.linear(i)[0]))),
        })
    }
}

/// See [`Palette::gray_step`].
#[derive(Debug, Clone, Copy)]
pub(crate) struct GrayStep {
    pub threshold: f32,
    pub colors: [(u8, f32); 2],
}

/// Finds the closest palette color, with the first one winning a tie.
///
/// The color space is split into a grid. Each cell lists the colors that are
/// closest to some point inside it, which is usually only one or two. Cells are
/// filled in when they are first needed.
#[derive(Debug)]
pub(crate) struct Nearest {
    palette: Vec<Linear>,
    /// `start << 8 | (count - 1)` for a range of `candidates`, or `UNKNOWN`.
    cells: Vec<u32>,
    /// Red, green, blue, and palette index, in palette order for each cell.
    candidates: Vec<[u16; 4]>,
}

const UNKNOWN: u32 = u32::MAX;
const CELL_BITS: u32 = 5;
const CELL_SHIFT: u32 = 16 - CELL_BITS;

/// The exact distance is at most 3 lower than `weighted_sum / 5000`, so a lead
/// of this much settles a comparison without any slow divisions.
const CLEAR_LEAD: u64 = 3 * 5000;

impl Nearest {
    pub(crate) fn new(palette: &Palette) -> Self {
        Self {
            palette: palette.linear.clone(),
            cells: vec![UNKNOWN; 1 << (3 * CELL_BITS)],
            candidates: Vec::new(),
        }
    }

    #[inline]
    pub(crate) fn find(&mut self, color: Linear) -> u8 {
        let [r, g, b] = color.map(|v| usize::from(v >> CELL_SHIFT));
        let cell = (r << (2 * CELL_BITS)) | (g << CELL_BITS) | b;
        let mut range = self.cells[cell];
        if range == UNKNOWN {
            range = self.fill(cell, color);
        }
        let start = (range >> 8) as usize;
        let candidates = &self.candidates[start..=start + (range & 0xFF) as usize];
        if let [only] = candidates {
            return only[3] as u8;
        }

        let mut best = 0;
        let (mut lowest, mut second) = (u64::MAX, u64::MAX);
        for &[r, g, b, index] in candidates {
            let sum = weighted_sum(color, [r, g, b]);
            if sum < lowest {
                second = lowest;
                lowest = sum;
                best = index;
            } else if sum < second {
                second = sum;
            }
        }
        if second - lowest >= CLEAR_LEAD {
            return best as u8;
        }
        closest_exact(
            color,
            candidates.iter().map(|&[r, g, b, i]| (i as u8, [r, g, b])),
        )
    }

    /// Lists the colors that can win somewhere in the cell around `color`.
    #[cold]
    fn fill(&mut self, cell: usize, color: Linear) -> u32 {
        let low = color.map(|v| (v >> CELL_SHIFT) << CELL_SHIFT);
        let high = low.map(|v| v | ((1 << CELL_SHIFT) - 1));
        // The points of the cell closest to and farthest from a color.
        let nearest = |c: Linear| [0, 1, 2].map(|i| c[i].clamp(low[i], high[i]));
        let farthest = |c: Linear| {
            [0, 1, 2].map(|i| {
                if c[i].abs_diff(low[i]) > c[i].abs_diff(high[i]) {
                    low[i]
                } else {
                    high[i]
                }
            })
        };
        // Some color is always at least this close, so others must be able to
        // match it.
        let limit = self
            .palette
            .iter()
            .map(|&c| weighted_sum(farthest(c), c))
            .min();
        let limit = limit.unwrap_or(0) + CLEAR_LEAD;

        let start = self.candidates.len();
        for (i, &c) in self.palette.iter().enumerate() {
            if weighted_sum(nearest(c), c) <= limit {
                self.candidates.push([c[0], c[1], c[2], i as u16]);
            }
        }
        let range = ((start as u32) << 8) | (self.candidates.len() - start - 1) as u32;
        self.cells[cell] = range;
        range
    }
}

/// The plain search that defines the right answer.
#[cold]
fn closest_exact(color: Linear, palette: impl Iterator<Item = (u8, Linear)>) -> u8 {
    // `min_by_key` returns the first of several equal elements.
    palette
        .min_by_key(|&(_, c)| distance(color, c))
        .map_or(0, |(i, _)| i)
}

/// Roughly 5000 times [`distance`].
#[inline]
fn weighted_sum(a: Linear, b: Linear) -> u64 {
    let sq = |c: usize| u64::from(quarter_square(a[c], b[c]));
    1063 * sq(0) + 3576 * sq(1) + 361 * sq(2)
}

/// A quarter of the squared difference.
#[inline]
fn quarter_square(a: u16, b: u16) -> u32 {
    let d = u32::from(a.abs_diff(b));
    (d * d) >> 2
}

/// Distance between two colors, with channels weighted by luminance.
///
/// Each division truncates on its own, which upstream does and which changes
/// some results.
#[inline]
fn distance(a: Linear, b: Linear) -> u64 {
    let sq = |c: usize| u64::from(quarter_square(a[c], b[c]));
    1063 * sq(0) / 5000 + 447 * sq(1) / 625 + 361 * sq(2) / 5000
}

#[cfg(test)]
mod tests {
    use super::*;

    fn exact(palette: &Palette, color: Linear) -> u8 {
        closest_exact(color, (0..=255).zip(palette.linear.iter().copied()))
    }

    #[test]
    fn linear_table_has_expected_values() {
        let t = linear_table();
        assert_eq!((t[0], t[255]), (0, 65535));
        assert_eq!(t[1], 20); // 65535 / 255 / 12.92 = 19.89
        assert!(t.windows(2).all(|w| w[0] < w[1]));
    }

    #[test]
    fn round_clamp_rounds_ties_to_even() {
        assert_eq!([0.5, 1.5, 2.5].map(round_clamp), [0.0, 2.0, 2.0]);
        assert_eq!(
            [-1.0, 70000.0, f32::NAN].map(round_clamp),
            [0.0, 65535.0, 0.0]
        );
    }

    #[test]
    fn round_clamp_matches_the_standard_library() {
        for i in 0..=65535u16 {
            let base = f32::from(i);
            for v in [0.0, 0.25, 0.5, 0.75].map(|f| base + f) {
                for v in [v.next_down(), v, v.next_up()] {
                    let expected = v.clamp(0.0, 65535.0).round_ties_even();
                    assert_eq!(round_clamp(v), expected, "{v}");
                }
            }
        }
    }

    #[test]
    fn first_duplicate_color_wins() {
        let p = Palette::new(&[[0; 3], [255; 3], [255; 3]]).unwrap();
        assert_eq!(Nearest::new(&p).find([65535; 3]), 1);
    }

    /// The fast search must agree with the exact one, above all near ties.
    #[test]
    fn nearest_matches_exact_search() {
        // A small generator is enough to spread the samples.
        let mut state = 1u64;
        let mut next = || {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040);
            (state >> 40) as u16
        };
        for size in [2, 3, 5, 16, 256] {
            let colors: Vec<Rgb> = (0..size).map(|_| [(); 3].map(|()| next() as u8)).collect();
            let palette = Palette::new(&colors).unwrap();
            let mut nearest = Nearest::new(&palette);
            for _ in 0..20_000 {
                let random = [(); 3].map(|()| next());
                // Halfway between two colors, plus a small nudge.
                let a = palette.linear[usize::from(next()) % size];
                let b = palette.linear[usize::from(next()) % size];
                let middle = [0, 1, 2].map(|c| {
                    let sum = u32::from(a[c]) + u32::from(b[c]);
                    ((sum / 2) as u16).saturating_add(next() % 3)
                });
                for color in [random, middle] {
                    assert_eq!(nearest.find(color), exact(&palette, color), "{color:?}");
                }
            }
        }
    }

    #[test]
    fn gray_table_matches_exact_search() {
        let gray = |values: &[u8]| values.iter().map(|&v| [v; 3]).collect::<Vec<Rgb>>();
        for colors in [
            gray(&[0, 255]),
            gray(&[255, 0]),
            gray(&[200, 3, 3, 90, 200, 1]),
            gray(&(0..=255).collect::<Vec<u8>>()),
            gray(&(0..=255).rev().collect::<Vec<u8>>()),
        ] {
            let palette = Palette::new(&colors).unwrap();
            let table = palette.gray_table().unwrap();
            for v in 0..=u16::MAX {
                assert_eq!(table[usize::from(v)], exact(&palette, [v; 3]), "{v}");
            }
        }
        assert!(
            Palette::new(&[[0; 3], [1, 2, 3]])
                .unwrap()
                .gray_table()
                .is_none()
        );
    }

    #[test]
    fn gray_step_matches_the_table() {
        for colors in [[[0; 3], [255; 3]], [[255; 3], [0; 3]], [[90; 3], [91; 3]]] {
            let palette = Palette::new(&colors).unwrap();
            let step = palette.gray_step().unwrap();
            for v in 0..=u16::MAX {
                let (index, value) = step.colors[usize::from(f32::from(v) >= step.threshold)];
                assert_eq!(index, palette.gray_table().unwrap()[usize::from(v)], "{v}");
                assert_eq!(value, f32::from(palette.linear(index)[0]));
            }
        }
        assert!(
            Palette::new(&[[9; 3], [9; 3]])
                .unwrap()
                .gray_step()
                .is_none()
        );
    }

    #[test]
    fn palette_size_is_limited() {
        assert!(Palette::new(&[[0; 3]]).is_err());
        assert!(Palette::new(&[[0; 3]; 256]).is_ok());
        assert!(Palette::new(&[[0; 3]; 257]).is_err());
    }
}
