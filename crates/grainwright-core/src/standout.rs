// SPDX-License-Identifier: GPL-3.0-or-later

use crate::color::linear_table;
use crate::{Image, Rgb};

/// Boxes per channel when similar colors are grouped.
const SIDE: usize = 32;
/// A color needs one in this many pixels to be picked before rarer ones.
const RARE: u64 = 2000;

/// Picks the colors of an image that stand out: the darkest and the lightest,
/// then always the one that differs most from those already picked. Averages
/// would be duller than the image, and dithering cannot mix a color that lies
/// outside the palette. Fully transparent pixels are ignored.
#[derive(Debug)]
pub(crate) struct StandoutColors {
    boxes: Vec<Group>,
    /// One bit for each of the 2^24 colors.
    seen: Vec<u64>,
    count: usize,
}

#[derive(Debug, Clone, Copy, Default)]
struct Group {
    pixels: u64,
    sums: [u64; 3],
}

impl Group {
    fn add(&mut self, other: &Self) {
        self.pixels += other.pixels;
        for (sum, more) in self.sums.iter_mut().zip(other.sums) {
            *sum += more;
        }
    }

    fn average(&self) -> Rgb {
        self.sums
            .map(|sum| ((sum + self.pixels / 2) / self.pixels) as u8)
    }
}

impl StandoutColors {
    /// Counts the colors of the image, to pick `count` of them.
    pub(crate) fn new(image: &Image, count: usize) -> Self {
        let mut boxes = vec![Group::default(); SIDE * SIDE * SIDE];
        let mut seen = vec![0u64; (1 << 24) / 64];
        for &[r, g, b, _] in image.pixels().iter().filter(|p| p[3] > 0) {
            let [red, green, blue] = [r, g, b].map(usize::from);
            let group = &mut boxes[box_index(red / 8, green / 8, blue / 8)];
            group.pixels += 1;
            group.sums[0] += u64::from(r);
            group.sums[1] += u64::from(g);
            group.sums[2] += u64::from(b);
            let color = red << 16 | green << 8 | blue;
            seen[color / 64] |= 1 << (color % 64);
        }
        Self { boxes, seen, count }
    }

    /// The palette, from dark to light. If the image has too few colors, the
    /// last one repeats.
    pub(crate) fn pick(&self) -> Vec<Rgb> {
        let distinct: usize = self.seen.iter().map(|w| w.count_ones() as usize).sum();
        let mut picks = Picks::new(self.count);
        if distinct > self.count {
            picks.extend(&self.common());
            // Images with few or very similar colors need the finer steps.
            if !picks.full() {
                let filled = self.boxes.iter().filter(|b| b.pixels > 0);
                picks.extend(&filled.map(Group::average).collect::<Vec<_>>());
            }
        }
        if !picks.full() {
            picks.extend(&self.distinct());
        }
        picks.finish()
    }

    /// Averages of neighboring boxes, without those that few pixels have.
    fn common(&self) -> Vec<Rgb> {
        let pixels: u64 = self.boxes.iter().map(|b| b.pixels).sum();
        let near = |i: usize| i.saturating_sub(1)..(i + 2).min(SIDE);
        let mut colors = Vec::new();
        for (index, center) in self.boxes.iter().enumerate() {
            if center.pixels == 0 {
                continue;
            }
            let mut group = Group::default();
            for r in near(index / SIDE / SIDE) {
                for g in near(index / SIDE % SIDE) {
                    for b in near(index % SIDE) {
                        group.add(&self.boxes[box_index(r, g, b)]);
                    }
                }
            }
            if group.pixels * RARE >= pixels {
                colors.push(group.average());
            }
        }
        colors
    }

    fn distinct(&self) -> Vec<Rgb> {
        let mut colors = Vec::new();
        for (index, &word) in self.seen.iter().enumerate() {
            let mut rest = word;
            while rest != 0 {
                let color = index * 64 + rest.trailing_zeros() as usize;
                colors.push([(color >> 16) as u8, (color >> 8) as u8, color as u8]);
                rest &= rest - 1;
            }
        }
        colors
    }
}

fn box_index(r: usize, g: usize, b: usize) -> usize {
    (r * SIDE + g) * SIDE + b
}

struct Picks {
    colors: Vec<(Rgb, [f64; 3])>,
    count: usize,
}

impl Picks {
    fn new(count: usize) -> Self {
        Self {
            colors: Vec::with_capacity(count),
            count,
        }
    }

    fn full(&self) -> bool {
        self.colors.len() == self.count
    }

    /// Adds candidates until the palette is full or none is new.
    fn extend(&mut self, candidates: &[Rgb]) {
        let candidates: Vec<_> = candidates.iter().map(|&c| (c, oklab(c))).collect();
        if self.colors.is_empty() {
            let lightness = |a: &&(Rgb, [f64; 3]), b: &&(Rgb, [f64; 3])| a.1[0].total_cmp(&b.1[0]);
            self.colors.extend(candidates.iter().min_by(lightness));
            self.colors.extend(candidates.iter().max_by(lightness));
        }
        // How far each candidate is from the closest color picked so far.
        let mut distances = vec![f64::INFINITY; candidates.len()];
        let mut compared = 0;
        while !self.full() {
            for (_, picked) in &self.colors[compared..] {
                for (distance, (_, candidate)) in distances.iter_mut().zip(&candidates) {
                    *distance = distance.min(squared_distance(picked, candidate));
                }
            }
            compared = self.colors.len();
            let farthest = distances.iter().zip(&candidates);
            match farthest.max_by(|a, b| a.0.total_cmp(b.0)) {
                Some((&distance, &candidate)) if distance > 0.0 => self.colors.push(candidate),
                _ => return,
            }
        }
    }

    fn finish(mut self) -> Vec<Rgb> {
        self.colors.sort_by(|a, b| a.1[0].total_cmp(&b.1[0]));
        let mut colors: Vec<Rgb> = self.colors.into_iter().map(|c| c.0).collect();
        let last = colors.last().copied().unwrap_or_default();
        colors.resize(self.count, last);
        colors
    }
}

fn squared_distance(a: &[f64; 3], b: &[f64; 3]) -> f64 {
    let [l, x, y] = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    l * l + x * x + y * y
}

/// Converts to Oklab, where distances are close to how different colors look.
/// See <https://bottosson.github.io/posts/oklab/>.
fn oklab(color: Rgb) -> [f64; 3] {
    let table = linear_table();
    let [r, g, b] = color.map(|v| f64::from(table[usize::from(v)]) / 65535.0);
    let l = cube_root(0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b);
    let m = cube_root(0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b);
    let s = cube_root(0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b);
    [
        0.210_454_255_3 * l + 0.793_617_785_0 * m - 0.004_072_046_8 * s,
        1.977_998_495_1 * l - 2.428_592_205_0 * m + 0.450_593_709_9 * s,
        0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766_0 * s,
    ]
}

/// For values from 0 to 1. The standard function may round differently in
/// WebAssembly, which could change which color is picked.
fn cube_root(v: f64) -> f64 {
    if v <= 0.0 {
        return 0.0;
    }
    let mut root = 1.0;
    for _ in 0..24 {
        root = (2.0 * root + v / (root * root)) / 3.0;
    }
    root
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pick(colors: &[(Rgb, usize)], count: usize) -> Vec<Rgb> {
        let pixels: Vec<u8> = colors
            .iter()
            .flat_map(|&([r, g, b], n)| [r, g, b, 255].repeat(n))
            .collect();
        let image = Image::new(pixels.len() / 4, 1, pixels).unwrap();
        StandoutColors::new(&image, count).pick()
    }

    #[test]
    fn vivid_colors_win_over_many_dull_ones() {
        let mut colors: Vec<(Rgb, usize)> = (20..90).map(|v| ([v, v, v + 4], 100)).collect();
        colors.extend([([220, 30, 40], 80), ([30, 80, 220], 80)]);
        let picked = pick(&colors, 4);
        assert!(picked.contains(&[220, 30, 40]), "{picked:?}");
        assert!(picked.contains(&[30, 80, 220]), "{picked:?}");
    }

    #[test]
    fn a_few_stray_pixels_do_not_count() {
        let mut colors: Vec<(Rgb, usize)> = (0..=255).map(|v| ([v; 3], 100)).collect();
        colors.push(([255, 0, 255], 5));
        assert!(!pick(&colors, 4).contains(&[255, 0, 255]));
    }

    #[test]
    fn few_colors_are_kept_exactly() {
        let colors = [([10, 20, 30], 1), ([12, 20, 30], 500), ([200, 100, 50], 1)];
        let exact = [[10, 20, 30], [12, 20, 30], [200, 100, 50], [200, 100, 50]];
        assert_eq!(pick(&colors, 4), exact);
        let grays: Vec<(Rgb, usize)> = (0..=255).map(|v| ([v; 3], 1)).collect();
        assert!(pick(&grays, 256).iter().zip(0..).all(|(c, v)| *c == [v; 3]));
        let mut some = pick(&grays, 128);
        some.dedup();
        assert_eq!(some.len(), 128);
    }

    #[test]
    fn transparent_pixels_are_ignored() {
        let image = Image::new(2, 1, vec![9, 9, 9, 0, 200, 100, 50, 1]).unwrap();
        let picked = StandoutColors::new(&image, 4).pick();
        assert_eq!(picked, [[200, 100, 50]; 4]);
        let empty = Image::new(1, 1, vec![9, 9, 9, 0]).unwrap();
        assert_eq!(StandoutColors::new(&empty, 2).pick(), [[0; 3]; 2]);
    }

    #[test]
    fn cube_roots_are_exact_enough() {
        for v in 1..=65535 {
            let v = f64::from(v) / 65535.0;
            assert!((cube_root(v) - v.cbrt()).abs() < 1e-12, "{v}");
        }
    }
}
