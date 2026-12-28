// SPDX-License-Identifier: GPL-3.0-or-later
//
// Ported from https://github.com/joshdk/quantize (commit 65999d3), under the
// MIT license. See THIRD_PARTY.md.

use crate::{Image, Rgb};

/// Picks `count` colors that represent the image, using median cut. `count`
/// must be a power of two. Fully transparent pixels are ignored.
///
/// Each level sorts every group by its widest channel and splits it in half.
/// The sort is stable, so the starting order, column by column, matters.
pub(crate) fn median_cut(image: &Image, count: usize) -> Vec<Rgb> {
    debug_assert!(count.is_power_of_two());
    let pixels = image.pixels();
    let mut colors: Vec<Rgb> = Vec::with_capacity(pixels.len());
    for x in 0..image.width() {
        let column = pixels[x..].iter().step_by(image.width());
        colors.extend(column.filter(|p| p[3] > 0).map(|&[r, g, b, _]| [r, g, b]));
    }

    let mut scratch = vec![[0; 3]; colors.len()];
    let everything = 0..colors.len();
    let mut groups = vec![everything];
    for _ in 0..count.ilog2() {
        groups = groups
            .into_iter()
            .flat_map(|group| {
                sort_by_widest_channel(&mut colors[group.clone()], &mut scratch[group.clone()]);
                let middle = group.start + group.len() / 2;
                [group.start..middle, middle..group.end]
            })
            .collect();
    }
    groups
        .into_iter()
        .map(|group| average(&colors[group]))
        .collect()
}

fn sort_by_widest_channel(colors: &mut [Rgb], scratch: &mut [Rgb]) {
    let Some(&first) = colors.first() else { return };
    let (mut low, mut high) = (first, first);
    for color in colors.iter() {
        for c in 0..3 {
            low[c] = low[c].min(color[c]);
            high[c] = high[c].max(color[c]);
        }
    }
    let [r, g, b] = [0, 1, 2].map(|c| high[c] - low[c]);
    let channel = if r >= g && r >= b {
        0
    } else if g >= b {
        1
    } else {
        2
    };

    // A counting sort: stable, and linear in the number of pixels.
    let mut next = [0usize; 257];
    for color in colors.iter() {
        next[usize::from(color[channel]) + 1] += 1;
    }
    for i in 1..next.len() {
        next[i] += next[i - 1];
    }
    for color in colors.iter() {
        let position = &mut next[usize::from(color[channel])];
        scratch[*position] = *color;
        *position += 1;
    }
    colors.copy_from_slice(scratch);
}

fn average(colors: &[Rgb]) -> Rgb {
    let mut sums = [0u64; 3];
    for color in colors {
        for c in 0..3 {
            sums[c] += u64::from(color[c]);
        }
    }
    // An empty group gives black.
    sums.map(|sum| sum.checked_div(colors.len() as u64).unwrap_or(0) as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_images_still_fill_the_palette() {
        let image = Image::new(2, 1, vec![10, 20, 30, 255, 200, 100, 50, 255]).unwrap();
        assert_eq!(median_cut(&image, 2), [[10, 20, 30], [200, 100, 50]]);
        assert_eq!(median_cut(&image, 8).len(), 8);
    }

    #[test]
    fn transparent_pixels_are_ignored() {
        let image = Image::new(2, 1, vec![9, 9, 9, 0, 200, 100, 50, 1]).unwrap();
        assert!(median_cut(&image, 4).contains(&[200, 100, 50]));
        assert!(!median_cut(&image, 4).contains(&[9, 9, 9]));
        let empty = Image::new(1, 1, vec![9, 9, 9, 0]).unwrap();
        assert_eq!(median_cut(&empty, 2), [[0; 3]; 2]);
    }
}
