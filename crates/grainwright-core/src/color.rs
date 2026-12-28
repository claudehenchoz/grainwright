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

/// Limits to the 16-bit range and rounds ties to even.
#[inline]
pub(crate) fn round_clamp(v: f32) -> u16 {
    if v < 0.0 {
        0
    } else if v > 65535.0 {
        65535
    } else {
        // Same result as `round_ties_even`, which is a slow library call on
        // x86-64 without SSE4.1. At 2^23, an f32 has no room for a fraction,
        // so the addition rounds to an integer, with ties to even.
        const NO_FRACTION: f32 = 8_388_608.0;
        ((v + NO_FRACTION) - NO_FRACTION) as u16
    }
}

/// The colors a dithered image may use.
#[derive(Debug, Clone)]
pub struct Palette {
    colors: Vec<Rgb>,
    linear: Vec<Linear>,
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
        Ok(Self {
            colors: colors.to_vec(),
            linear: colors
                .iter()
                .map(|c| c.map(|v| table[usize::from(v)]))
                .collect(),
        })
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

    /// Index of the closest color. The first one wins a tie.
    ///
    /// Channels are weighted by luminance. Each division truncates on its own,
    /// which upstream does and which changes some results.
    #[inline]
    pub(crate) fn closest(&self, color: Linear) -> u8 {
        let sq = |a: u16, b: u16| {
            let d = u64::from(a.abs_diff(b));
            (d * d) >> 2
        };
        let mut best = 0;
        let mut best_distance = u64::MAX;
        for (i, c) in self.linear.iter().enumerate() {
            let distance = 1063 * sq(color[0], c[0]) / 5000
                + 447 * sq(color[1], c[1]) / 625
                + 361 * sq(color[2], c[2]) / 5000;
            if distance < best_distance {
                best = i;
                best_distance = distance;
            }
        }
        best as u8
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linear_table_has_expected_values() {
        let t = linear_table();
        assert_eq!((t[0], t[255]), (0, 65535));
        assert_eq!(t[1], 20); // 65535 / 255 / 12.92 = 19.89
        assert!(t.windows(2).all(|w| w[0] < w[1]));
    }

    #[test]
    fn round_clamp_rounds_ties_to_even() {
        assert_eq!([0.5, 1.5, 2.5].map(round_clamp), [0, 2, 2]);
        assert_eq!([-1.0, 70000.0].map(round_clamp), [0, 65535]);
    }

    #[test]
    fn round_clamp_matches_the_standard_library() {
        for i in 0..=65535u16 {
            let base = f32::from(i);
            for v in [0.0, 0.25, 0.5, 0.75].map(|f| base + f) {
                for v in [v.next_down(), v, v.next_up()] {
                    let expected = v.clamp(0.0, 65535.0).round_ties_even() as u16;
                    assert_eq!(round_clamp(v), expected, "{v}");
                }
            }
        }
    }

    #[test]
    fn first_duplicate_color_wins() {
        let p = Palette::new(&[[0; 3], [255; 3], [255; 3]]).unwrap();
        assert_eq!(p.closest([65535; 3]), 1);
    }

    #[test]
    fn palette_size_is_limited() {
        assert!(Palette::new(&[[0; 3]]).is_err());
        assert!(Palette::new(&[[0; 3]; 256]).is_ok());
        assert!(Palette::new(&[[0; 3]; 257]).is_err());
    }
}
