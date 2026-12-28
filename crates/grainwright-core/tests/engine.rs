// SPDX-License-Identifier: GPL-3.0-or-later

//! Switching recipes at any moment must give the same image as starting fresh.

use grainwright_core::{Engine, Image, MethodSettings, PaletteSource, Recipe, Resize};

/// A small random number generator (SplitMix64).
struct Random(u64);

impl Random {
    fn below(&mut self, n: usize) -> usize {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((z ^ (z >> 31)) % n as u64) as usize
    }

    fn pick<T: Clone>(&mut self, items: &[T]) -> T {
        items[self.below(items.len())].clone()
    }
}

fn change(recipe: &mut Recipe, random: &mut Random) {
    let method = |json: &str| serde_json::from_str::<MethodSettings>(json).unwrap();
    match random.below(10) {
        0 => {
            recipe.resize = Resize {
                width: random.pick(&[None, Some(20), Some(61)]),
                height: random.pick(&[None, Some(33)]),
            };
        }
        1 => recipe.grayscale = !recipe.grayscale,
        2 => recipe.saturation = random.pick(&[0.0, 40.0, -100.0]),
        3 => recipe.contrast = random.pick(&[0.0, 25.0]),
        4 => recipe.brightness = random.pick(&[0.0, -12.5]),
        5 | 6 => {
            recipe.recolor = None;
            recipe.palette = random.pick(&[
                PaletteSource::Fixed {
                    colors: vec![[0; 3], [255; 3]],
                },
                PaletteSource::Fixed {
                    colors: vec![[0; 3], [200, 30, 40], [90, 220, 120]],
                },
                PaletteSource::Auto { count: 4 },
                PaletteSource::Auto { count: 32 },
            ]);
        }
        7 => {
            recipe.method = random.pick(&[
                method(r#"{"kind": "bayer", "x": 4, "y": 4}"#),
                method(r#"{"kind": "diffusion", "matrix": "Stucki", "serpentine": true}"#),
                method(
                    r#"{"kind": "random", "seed": 5, "varyPerFrame": true,
                        "range": {"mode": "uniform", "min": -0.5, "max": 0.5}}"#,
                ),
            ]);
        }
        8 => recipe.strength = random.pick(&[1.0, 0.6]),
        _ => {
            let count = match &recipe.palette {
                PaletteSource::Fixed { colors } => colors.len(),
                PaletteSource::Auto { count } => *count,
            };
            recipe.recolor = random.pick(&[
                None,
                Some((0..count).map(|i| [i as u8 * 7, 9, 200, 180]).collect()),
            ]);
        }
    }
}

#[test]
fn interrupted_renders_match_fresh_ones() {
    std::thread::scope(|scope| {
        for seed in 1..=4 {
            scope.spawn(move || switch_recipes(Random(seed), 400));
        }
    });
}

fn switch_recipes(mut random: Random, rounds: usize) {
    let pixels = (0..40 * 30).flat_map(|i| {
        [
            (i * 7) as u8,
            (i / 3) as u8,
            (i * i) as u8,
            if i % 11 == 0 { 0 } else { 255 },
        ]
    });
    let source = Image::new(40, 30, pixels.collect()).unwrap();
    let mut engine = Engine::new(source.clone());
    let mut recipe = Recipe::default();
    let mut finished = 0;
    for _ in 0..rounds {
        for _ in 0..=random.below(3) {
            change(&mut recipe, &mut random);
        }
        let frame = random.below(2) as u32;
        engine.begin(&recipe, frame).unwrap();

        // Half of the renders are cut off early.
        let mut steps = if random.below(2) == 0 {
            random.below(12)
        } else {
            usize::MAX
        };
        let mut out = Vec::new();
        let mut next = 0;
        while !engine.is_finished() && steps > 0 {
            let rows = engine.step(random.pick(&[1, 90, 400]), &mut out);
            assert_eq!(rows.start, next, "rows must come in order");
            next = rows.end;
            steps -= 1;
        }
        let expected = recipe.render(&source, frame).unwrap();
        assert!(
            expected.rgba().starts_with(&out),
            "wrong pixels for {}",
            recipe.to_json()
        );
        if engine.is_finished() {
            finished += 1;
            assert_eq!(out.len(), expected.rgba().len());
            let same = engine.with_rendered(|r| {
                r.indices() == expected.indices() && r.colors() == expected.colors()
            });
            assert_eq!(same, Some(true));
        } else {
            assert_eq!(engine.with_rendered(|_| ()), None);
        }
    }
    assert!(finished > rounds / 4);
}
