// SPDX-License-Identifier: MPL-2.0
//
// Matrix tables ported from https://github.com/makew0rld/dither
// (ordered_ditherers.go and error_diffusers.go, commit 6055917).
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. See LICENSES/MPL-2.0.txt.

//! Built-in ordered and error diffusion matrices.

/// A built-in ordered dithering matrix.
#[derive(Debug, Clone, Copy)]
pub struct OrderedTable {
    /// Name used in recipes.
    pub id: &'static str,
    /// Divisor for every cell.
    pub max: u32,
    /// Cells, one slice per row.
    pub rows: &'static [&'static [u32]],
}

/// A built-in error diffusion matrix, stored as numerators over one divisor.
#[derive(Debug, Clone, Copy)]
pub struct DiffusionTable {
    /// Name used in recipes.
    pub id: &'static str,
    /// Other names accepted on input.
    pub aliases: &'static [&'static str],
    /// Divisor for every numerator.
    pub divisor: u8,
    /// Numerators, one slice per row.
    pub rows: &'static [&'static [u8]],
}

/// Every built-in ordered matrix.
#[rustfmt::skip]
pub const ORDERED: &[OrderedTable] = &[
    OrderedTable { id: "ClusteredDot4x4", max: 16, rows: &[
        &[12, 5, 6, 13],
        &[4, 0, 1, 7],
        &[11, 3, 2, 8],
        &[15, 10, 9, 14],
    ] },
    OrderedTable { id: "ClusteredDotDiagonal8x8", max: 64, rows: &[
        &[24, 10, 12, 26, 35, 47, 49, 37],
        &[8, 0, 2, 14, 45, 59, 61, 51],
        &[22, 6, 4, 16, 43, 57, 63, 53],
        &[30, 20, 18, 28, 33, 41, 55, 39],
        &[34, 46, 48, 36, 25, 11, 13, 27],
        &[44, 58, 60, 50, 9, 1, 3, 15],
        &[42, 56, 62, 52, 23, 7, 5, 17],
        &[32, 40, 54, 38, 31, 21, 19, 29],
    ] },
    OrderedTable { id: "Vertical5x3", max: 15, rows: &[
        &[9, 3, 0, 6, 12],
        &[10, 4, 1, 7, 13],
        &[11, 5, 2, 8, 14],
    ] },
    OrderedTable { id: "Horizontal3x5", max: 15, rows: &[
        &[9, 10, 11],
        &[3, 4, 5],
        &[0, 1, 2],
        &[6, 7, 8],
        &[12, 13, 14],
    ] },
    OrderedTable { id: "ClusteredDotDiagonal6x6", max: 18, rows: &[
        &[8, 6, 7, 9, 11, 10],
        &[5, 0, 1, 12, 17, 16],
        &[4, 3, 2, 13, 14, 15],
        &[9, 11, 10, 8, 6, 8],
        &[12, 17, 16, 5, 0, 1],
        &[13, 14, 15, 4, 3, 2],
    ] },
    OrderedTable { id: "ClusteredDotDiagonal8x8_2", max: 32, rows: &[
        &[13, 11, 12, 15, 18, 20, 19, 16],
        &[4, 3, 2, 9, 27, 28, 29, 22],
        &[5, 0, 1, 10, 26, 31, 30, 21],
        &[8, 6, 7, 14, 23, 25, 24, 17],
        &[18, 20, 19, 16, 13, 11, 12, 15],
        &[27, 28, 29, 22, 4, 3, 2, 9],
        &[26, 31, 30, 21, 5, 0, 1, 10],
        &[23, 25, 24, 17, 8, 6, 7, 14],
    ] },
    OrderedTable { id: "ClusteredDotDiagonal16x16", max: 128, rows: &[
        &[63, 58, 50, 40, 41, 51, 59, 60, 64, 69, 77, 87, 86, 76, 68, 67],
        &[57, 33, 27, 18, 19, 28, 34, 52, 70, 94, 100, 109, 108, 99, 93, 75],
        &[49, 26, 13, 11, 12, 15, 29, 44, 78, 101, 114, 116, 115, 112, 98, 83],
        &[39, 17, 4, 3, 2, 9, 20, 42, 87, 110, 123, 124, 125, 118, 107, 85],
        &[38, 16, 5, 0, 1, 10, 21, 43, 89, 111, 122, 127, 126, 117, 106, 84],
        &[48, 25, 8, 6, 7, 14, 30, 45, 79, 102, 119, 121, 120, 113, 97, 82],
        &[56, 32, 24, 23, 22, 31, 35, 53, 71, 95, 103, 104, 105, 96, 92, 74],
        &[62, 55, 47, 37, 36, 46, 54, 61, 65, 72, 80, 90, 91, 81, 73, 66],
        &[64, 69, 77, 87, 86, 76, 68, 67, 63, 58, 50, 40, 41, 51, 59, 60],
        &[70, 94, 100, 109, 108, 99, 93, 75, 57, 33, 27, 18, 19, 28, 34, 52],
        &[78, 101, 114, 116, 115, 112, 98, 83, 49, 26, 13, 11, 12, 15, 29, 44],
        &[87, 110, 123, 124, 125, 118, 107, 85, 39, 17, 4, 3, 2, 9, 20, 42],
        &[89, 111, 122, 127, 126, 117, 106, 84, 38, 16, 5, 0, 1, 10, 21, 43],
        &[79, 102, 119, 121, 120, 113, 97, 82, 48, 25, 8, 6, 7, 14, 30, 45],
        &[71, 95, 103, 104, 105, 96, 92, 74, 56, 32, 24, 23, 22, 31, 35, 53],
        &[65, 72, 80, 90, 91, 81, 73, 66, 62, 55, 47, 37, 36, 46, 54, 61],
    ] },
    OrderedTable { id: "ClusteredDot6x6", max: 36, rows: &[
        &[34, 29, 17, 21, 30, 35],
        &[28, 14, 9, 16, 20, 31],
        &[13, 8, 4, 5, 15, 19],
        &[12, 3, 0, 1, 10, 18],
        &[27, 7, 2, 6, 23, 24],
        &[33, 26, 11, 22, 25, 32],
    ] },
    OrderedTable { id: "ClusteredDotSpiral5x5", max: 25, rows: &[
        &[20, 21, 22, 23, 24],
        &[19, 6, 7, 8, 9],
        &[18, 5, 0, 1, 10],
        &[17, 4, 3, 2, 11],
        &[16, 15, 14, 13, 12],
    ] },
    OrderedTable { id: "ClusteredDotHorizontalLine", max: 36, rows: &[
        &[35, 33, 31, 30, 32, 34],
        &[23, 21, 19, 18, 20, 22],
        &[11, 9, 7, 6, 8, 10],
        &[5, 3, 1, 0, 2, 4],
        &[17, 15, 13, 12, 14, 16],
        &[29, 27, 25, 24, 26, 28],
    ] },
    OrderedTable { id: "ClusteredDotVerticalLine", max: 36, rows: &[
        &[35, 23, 11, 5, 17, 29],
        &[33, 21, 9, 3, 15, 27],
        &[31, 19, 7, 1, 13, 25],
        &[30, 18, 6, 0, 12, 24],
        &[32, 20, 8, 2, 14, 26],
        &[34, 22, 10, 4, 16, 28],
    ] },
    OrderedTable { id: "ClusteredDot8x8", max: 64, rows: &[
        &[3, 9, 17, 27, 25, 15, 7, 1],
        &[11, 29, 38, 46, 44, 36, 23, 5],
        &[19, 40, 52, 58, 56, 50, 34, 13],
        &[31, 48, 60, 63, 62, 54, 42, 21],
        &[30, 47, 59, 63, 61, 53, 41, 20],
        &[18, 39, 51, 57, 55, 49, 33, 12],
        &[10, 28, 37, 45, 43, 35, 22, 4],
        &[2, 8, 16, 26, 24, 14, 6, 0],
    ] },
    OrderedTable { id: "ClusteredDot6x6_2", max: 36, rows: &[
        &[34, 25, 21, 17, 29, 33],
        &[30, 13, 9, 5, 12, 24],
        &[18, 6, 1, 0, 8, 20],
        &[22, 10, 2, 3, 4, 16],
        &[26, 14, 7, 11, 15, 28],
        &[35, 31, 19, 23, 27, 32],
    ] },
    OrderedTable { id: "ClusteredDot6x6_3", max: 36, rows: &[
        &[30, 22, 16, 21, 33, 35],
        &[24, 11, 7, 9, 26, 28],
        &[13, 5, 0, 2, 14, 19],
        &[15, 3, 1, 4, 12, 18],
        &[27, 8, 6, 10, 25, 29],
        &[32, 20, 17, 23, 31, 34],
    ] },
    OrderedTable { id: "ClusteredDotDiagonal8x8_3", max: 32, rows: &[
        &[13, 9, 5, 12, 18, 22, 26, 19],
        &[6, 1, 0, 8, 25, 30, 31, 23],
        &[10, 2, 3, 4, 21, 29, 28, 27],
        &[14, 7, 11, 15, 17, 24, 20, 16],
        &[18, 22, 26, 19, 13, 9, 5, 12],
        &[25, 30, 31, 23, 6, 1, 0, 8],
        &[21, 29, 28, 27, 10, 2, 3, 4],
        &[17, 24, 20, 16, 14, 7, 11, 15],
    ] },
];

/// Every built-in error diffusion matrix.
#[rustfmt::skip]
pub const DIFFUSION: &[DiffusionTable] = &[
    DiffusionTable { id: "Simple2D", aliases: &[], divisor: 2, rows: &[
        &[0, 1],
        &[1, 0],
    ] },
    DiffusionTable { id: "FloydSteinberg", aliases: &[], divisor: 16, rows: &[
        &[0, 0, 7],
        &[3, 5, 1],
    ] },
    DiffusionTable { id: "FalseFloydSteinberg", aliases: &[], divisor: 8, rows: &[
        &[0, 3],
        &[3, 2],
    ] },
    DiffusionTable { id: "JarvisJudiceNinke", aliases: &[], divisor: 48, rows: &[
        &[0, 0, 0, 7, 5],
        &[3, 5, 7, 5, 3],
        &[1, 3, 5, 3, 1],
    ] },
    DiffusionTable { id: "Atkinson", aliases: &[], divisor: 8, rows: &[
        &[0, 0, 1, 1],
        &[1, 1, 1, 0],
        &[0, 1, 0, 0],
    ] },
    DiffusionTable { id: "Stucki", aliases: &[], divisor: 42, rows: &[
        &[0, 0, 0, 8, 4],
        &[2, 4, 8, 4, 2],
        &[1, 2, 4, 2, 1],
    ] },
    DiffusionTable { id: "Burkes", aliases: &[], divisor: 32, rows: &[
        &[0, 0, 0, 8, 4],
        &[2, 4, 8, 4, 2],
    ] },
    DiffusionTable { id: "Sierra", aliases: &["Sierra3"], divisor: 32, rows: &[
        &[0, 0, 0, 5, 3],
        &[2, 4, 5, 4, 2],
        &[0, 2, 3, 2, 0],
    ] },
    DiffusionTable { id: "TwoRowSierra", aliases: &["Sierra2"], divisor: 16, rows: &[
        &[0, 0, 0, 4, 3],
        &[1, 2, 3, 2, 1],
    ] },
    DiffusionTable { id: "SierraLite", aliases: &["Sierra2_4A"], divisor: 4, rows: &[
        &[0, 0, 2],
        &[1, 1, 0],
    ] },
    DiffusionTable { id: "StevenPigeon", aliases: &[], divisor: 14, rows: &[
        &[0, 0, 0, 2, 1],
        &[0, 2, 2, 2, 0],
        &[1, 0, 1, 0, 1],
    ] },
];

/// Compares matrix names, ignoring case and treating `-` and `_` as equal.
fn same_name(a: &str, b: &str) -> bool {
    let norm = |c: u8| {
        if c == b'-' {
            b'_'
        } else {
            c.to_ascii_lowercase()
        }
    };
    a.bytes().map(norm).eq(b.bytes().map(norm))
}

/// Finds a built-in ordered matrix by name.
pub fn find_ordered(name: &str) -> Option<&'static OrderedTable> {
    ORDERED.iter().find(|t| same_name(t.id, name))
}

/// Finds a built-in error diffusion matrix by name or alias.
pub fn find_diffusion(name: &str) -> Option<&'static DiffusionTable> {
    DIFFUSION
        .iter()
        .find(|t| same_name(t.id, name) || t.aliases.iter().any(|a| same_name(a, name)))
}

/// Upstream's hand-made Bayer matrices for sizes that are not powers of two.
pub(crate) const BAYER_3X3: &[&[u32]] = &[&[0, 5, 2], &[3, 8, 7], &[6, 1, 4]];
pub(crate) const BAYER_5X3: &[&[u32]] =
    &[&[0, 12, 7, 3, 9], &[14, 8, 1, 5, 11], &[6, 4, 10, 13, 2]];
/// Contains 16 although its divisor is 15. Upstream does too, so it stays.
pub(crate) const BAYER_3X5: &[&[u32]] = &[
    &[0, 14, 16],
    &[12, 8, 4],
    &[7, 1, 10],
    &[3, 5, 13],
    &[9, 11, 2],
];
