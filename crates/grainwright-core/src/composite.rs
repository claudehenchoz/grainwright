// SPDX-License-Identifier: GPL-3.0-or-later

use crate::Rgba;

/// Turns palette indices into RGBA pixels, combining each color's alpha with
/// the source image's alpha.
///
/// `colors` is the recolor palette if there is one, otherwise the dither
/// palette. All slices must cover the same pixels.
///
/// # Panics
///
/// If the slice lengths do not match, or an index is outside `colors`.
pub fn composite(indices: &[u8], source: &[u8], colors: &[Rgba], out: &mut [u8]) {
    assert_eq!(source.len(), indices.len() * 4);
    assert_eq!(out.len(), indices.len() * 4);
    let (source, _) = source.as_chunks::<4>();
    let (out, _) = out.as_chunks_mut::<4>();
    for ((&index, src), dst) in indices.iter().zip(source).zip(out) {
        *dst = blend(colors[usize::from(index)], src[3]);
    }
}

/// Combines a color with the alpha of the source pixel.
pub(crate) fn blend([r, g, b, a]: Rgba, source_alpha: u8) -> Rgba {
    let alpha = ((u32::from(source_alpha) * u32::from(a) + 127) / 255) as u8;
    if alpha == 0 { [0; 4] } else { [r, g, b, alpha] }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn combines_alpha() {
        let source = [9, 9, 9, 255, 9, 9, 9, 128, 9, 9, 9, 0, 9, 9, 9, 128];
        let colors = [[10, 20, 30, 255], [40, 50, 60, 128]];
        let mut out = [0; 16];
        composite(&[0, 0, 0, 1], &source, &colors, &mut out);
        assert_eq!(
            out,
            [10, 20, 30, 255, 10, 20, 30, 128, 0, 0, 0, 0, 40, 50, 60, 64]
        );
    }
}
