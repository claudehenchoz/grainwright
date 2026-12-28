// SPDX-License-Identifier: MPL-2.0
//
// The Bayer generator is ported from https://github.com/makew0rld/dither
// (pixelmappers.go, commit 6055917). This Source Code Form is subject to the
// terms of the Mozilla Public License, v. 2.0. See LICENSES/MPL-2.0.txt.

use crate::Error;
use crate::matrices::{self, BAYER_3X3, BAYER_3X5, BAYER_5X3};

const MAX_ORDERED_SIDE: usize = 256;
const MAX_DIFFUSION_SIDE: usize = 32;

/// Noise limits for random dithering, as fractions of the full channel range.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum RandomRange {
    /// The same limits for every channel.
    Uniform {
        /// Lower limit.
        min: f32,
        /// Upper limit.
        max: f32,
    },
    /// Minimum and maximum for red, green, and blue.
    Rgb([(f32, f32); 3]),
}

/// A dithering method.
#[derive(Debug, Clone, PartialEq)]
pub enum Method {
    /// Random noise. Strength has no effect.
    Random {
        /// The same seed always gives the same noise.
        seed: u32,
        /// How much noise to add.
        range: RandomRange,
    },
    /// Ordered dithering, including Bayer.
    Ordered(OrderedMatrix),
    /// Error diffusion.
    Diffusion {
        /// Where the error goes.
        matrix: DiffusionMatrix,
        /// Whether to alternate direction on each row.
        serpentine: bool,
    },
}

/// Checks that rows form a rectangle and returns its width and height.
fn rectangle<T, R: AsRef<[T]>>(rows: &[R], limit: usize) -> Result<(usize, usize), Error> {
    let width = rows.first().map_or(0, |r| r.as_ref().len());
    if width == 0 {
        return Err(Error::matrix("The matrix is empty."));
    }
    for (i, row) in rows.iter().enumerate() {
        let len = row.as_ref().len();
        if len != width {
            return Err(Error::matrix(format!(
                "Row {} has {len} values, but row 1 has {width}.",
                i + 1
            )));
        }
    }
    if width > limit || rows.len() > limit {
        return Err(Error::matrix(format!(
            "The largest matrix size is {limit}x{limit}."
        )));
    }
    Ok((width, rows.len()))
}

/// A threshold matrix for ordered dithering.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OrderedMatrix {
    pub(crate) width: usize,
    pub(crate) height: usize,
    pub(crate) max: u32,
    pub(crate) cells: Vec<u32>,
}

impl OrderedMatrix {
    /// Creates a custom matrix. Every cell is divided by `max`.
    pub fn new<R: AsRef<[u32]>>(rows: &[R], max: u32) -> Result<Self, Error> {
        if max == 0 {
            return Err(Error::matrix("The max value must be at least 1."));
        }
        let (width, height) = rectangle(rows, MAX_ORDERED_SIDE)?;
        let cells = rows.iter().flat_map(|r| r.as_ref()).copied().collect();
        Ok(Self {
            width,
            height,
            max,
            cells,
        })
    }

    /// Looks up a built-in matrix.
    pub fn named(name: &str) -> Result<Self, Error> {
        let table = matrices::find_ordered(name).ok_or_else(|| {
            Error::matrix(format!("There is no ordered matrix named \"{name}\"."))
        })?;
        Self::new(table.rows, table.max)
    }

    /// Creates a Bayer matrix. Both sides must be powers of two up to 256,
    /// except for the sizes 3x3, 5x3, and 3x5.
    pub fn bayer(x: u32, y: u32) -> Result<Self, Error> {
        let special = match (x, y) {
            (3, 3) => Some(BAYER_3X3),
            (5, 3) => Some(BAYER_5X3),
            (3, 5) => Some(BAYER_3X5),
            _ => None,
        };
        if let Some(rows) = special {
            return Self::new(rows, x * y);
        }
        let valid = |side: u32| side.is_power_of_two() && side as usize <= MAX_ORDERED_SIDE;
        if !valid(x) || !valid(y) || (x, y) == (1, 1) {
            return Err(Error::matrix(format!(
                "{x}x{y} is not a Bayer size. Use powers of two up to 256, or 3x3, 5x3, or 3x5."
            )));
        }
        let cells = (0..y)
            .flat_map(|cy| (0..x).map(move |cx| bayer_cell(cx, cy, x, y)))
            .collect();
        Ok(Self {
            width: x as usize,
            height: y as usize,
            max: x * y,
            cells,
        })
    }
}

/// One cell of a Bayer matrix whose sides are powers of two.
///
/// Interleaves the bits of both coordinates, lowest result bit first. Based on
/// <https://bisqwit.iki.fi/story/howto/dither/jy/#Appendix%202ThresholdMatrix>.
fn bayer_cell(x: u32, y: u32, width: u32, height: u32) -> u32 {
    let m = width.ilog2();
    let l = height.ilog2();
    // `a` gives one bit per round. `b` gives as many as the side ratio needs.
    let (a, b, mut a_bit, mut b_bit) = if m == 0 || (m > l && l != 0) {
        (y, x ^ ((y << m) >> l), l, m)
    } else {
        (x, y ^ ((x << l) >> m), m, l)
    };
    let (a_total, b_total) = (a_bit, b_bit);
    let (mut value, mut bit, mut offset) = (0, 0, 0);
    while bit < m + l {
        a_bit -= 1;
        value |= ((a >> a_bit) & 1) << bit;
        bit += 1;
        offset += b_total;
        while offset >= a_total {
            b_bit -= 1;
            value |= ((b >> b_bit) & 1) << bit;
            bit += 1;
            offset -= a_total;
        }
    }
    value
}

/// A matrix of error weights.
#[derive(Debug, Clone, PartialEq)]
pub struct DiffusionMatrix {
    pub(crate) width: usize,
    pub(crate) height: usize,
    pub(crate) weights: Vec<f32>,
}

impl DiffusionMatrix {
    /// Creates a custom matrix. The current pixel is just before the first
    /// non-zero weight in the top row.
    pub fn new<R: AsRef<[f32]>>(rows: &[R]) -> Result<Self, Error> {
        let (width, height) = rectangle(rows, MAX_DIFFUSION_SIDE)?;
        let weights: Vec<f32> = rows.iter().flat_map(|r| r.as_ref()).copied().collect();
        if weights.iter().any(|w| !w.is_finite()) {
            return Err(Error::matrix("Every value must be a finite number."));
        }
        Ok(Self {
            width,
            height,
            weights,
        })
    }

    /// Looks up a built-in matrix.
    pub fn named(name: &str) -> Result<Self, Error> {
        let table = matrices::find_diffusion(name).ok_or_else(|| {
            Error::matrix(format!(
                "There is no error diffusion matrix named \"{name}\"."
            ))
        })?;
        let divisor = f32::from(table.divisor);
        let rows: Vec<Vec<f32>> = table
            .rows
            .iter()
            .map(|r| r.iter().map(|&n| f32::from(n) / divisor).collect())
            .collect();
        Self::new(&rows)
    }

    /// Column of the current pixel, which is -1 if the first weight is not zero.
    pub(crate) fn current_column(&self) -> isize {
        match self.weights[..self.width].iter().position(|&w| w != 0.0) {
            Some(i) => i as isize - 1,
            None => (self.width / 2) as isize,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(m: &OrderedMatrix) -> Vec<Vec<u32>> {
        m.cells.chunks(m.width).map(<[u32]>::to_vec).collect()
    }

    /// Expected values from upstream's `TestBayerMatrix`.
    #[test]
    fn bayer_matches_upstream() {
        let b = |x, y| rows(&OrderedMatrix::bayer(x, y).unwrap());
        assert_eq!(b(2, 2), [[0, 3], [2, 1]]);
        assert_eq!(
            b(4, 4),
            [[0, 12, 3, 15], [8, 4, 11, 7], [2, 14, 1, 13], [10, 6, 9, 5]]
        );
        assert_eq!(b(4, 2), [[0, 4, 2, 6], [3, 7, 1, 5]]);
        assert_eq!(b(2, 4), [[0, 3], [4, 7], [2, 1], [6, 5]]);
    }

    #[test]
    fn every_bayer_size_uses_each_value_once() {
        let sides = (0..=8).map(|i| 1u32 << i);
        for (x, y) in sides
            .clone()
            .flat_map(|x| sides.clone().map(move |y| (x, y)))
        {
            if (x, y) == (1, 1) {
                continue;
            }
            let mut cells = OrderedMatrix::bayer(x, y).unwrap().cells;
            cells.sort_unstable();
            assert!(cells.into_iter().eq(0..x * y), "{x}x{y}");
        }
    }

    #[test]
    fn invalid_bayer_sizes_are_rejected() {
        for (x, y) in [(0, 2), (1, 1), (3, 4), (5, 5), (512, 2)] {
            assert!(OrderedMatrix::bayer(x, y).is_err(), "{x}x{y}");
        }
    }

    #[test]
    fn invalid_matrices_are_rejected() {
        let error = OrderedMatrix::new(&[vec![1, 2, 3, 4], vec![1, 2, 3]], 4).unwrap_err();
        assert_eq!(error.message, "Row 2 has 3 values, but row 1 has 4.");
        assert!(OrderedMatrix::new(&[[1]], 0).is_err());
        assert!(OrderedMatrix::new::<Vec<u32>>(&[], 1).is_err());
        assert!(OrderedMatrix::new(&[Vec::new()], 1).is_err());
        assert!(OrderedMatrix::new(&[vec![0; 257]], 1).is_err());
        assert!(DiffusionMatrix::new(&[[0.0, f32::NAN]]).is_err());
        assert!(DiffusionMatrix::new(&[vec![0.0; 33]]).is_err());
    }

    #[test]
    fn names_are_flexible() {
        let named = |n| DiffusionMatrix::named(n).unwrap();
        assert_eq!(named("sierra2-4a"), named("SierraLite"));
        assert_eq!(named("Sierra2"), named("TwoRowSierra"));
        assert_eq!(named("SIERRA3"), named("Sierra"));
        assert!(OrderedMatrix::named("clustereddot6x6-2").is_ok());
        assert!(OrderedMatrix::named("nope").is_err());
        for t in matrices::ORDERED {
            assert!(OrderedMatrix::named(t.id).is_ok(), "{}", t.id);
        }
    }

    #[test]
    fn current_column_follows_the_first_weight() {
        let column = |row: &[f32]| DiffusionMatrix::new(&[row]).unwrap().current_column();
        assert_eq!(column(&[0.0, 0.5]), 0);
        assert_eq!(column(&[0.0, 0.0, 0.0, 0.1, 0.1]), 2);
        assert_eq!(column(&[0.5, 0.5]), -1);
        assert_eq!(column(&[0.0, 0.0, 0.0]), 1);
    }
}
