// SPDX-License-Identifier: GPL-3.0-or-later

//! Rules that hold for every method, whatever upstream does.

use grainwright_core::{
    DiffusionMatrix, ErrorCode, Method, OrderedMatrix, Palette, Plan, RandomRange,
};

const HALF: RandomRange = RandomRange::Uniform {
    min: -0.5,
    max: 0.5,
};

fn gray_palette() -> Palette {
    Palette::new(&[[0; 3], [255; 3]]).unwrap()
}

fn color_palette() -> Palette {
    Palette::new(&[[0; 3], [200, 30, 40], [20, 180, 60], [240, 240, 200]]).unwrap()
}

fn methods() -> Vec<Method> {
    vec![
        Method::Random {
            seed: 7,
            range: HALF,
        },
        Method::Random {
            seed: 7,
            range: RandomRange::Rgb([(-0.5, 0.5), (0.0, 0.2), (-0.1, 0.0)]),
        },
        Method::Ordered(OrderedMatrix::bayer(4, 8).unwrap()),
        Method::Diffusion {
            matrix: DiffusionMatrix::named("Stucki").unwrap(),
            serpentine: true,
        },
        Method::Diffusion {
            matrix: DiffusionMatrix::named("Burkes").unwrap(),
            serpentine: false,
        },
        // Weights on the current pixel's left, negative weights, and one row.
        Method::Diffusion {
            matrix: DiffusionMatrix::new(&[[0.7, -0.2, 0.3]]).unwrap(),
            serpentine: true,
        },
    ]
}

/// A colorful test image that needs no file.
fn image(width: usize, height: usize) -> Vec<u8> {
    (0..width * height)
        .flat_map(|i| {
            let (x, y) = (i % width, i / width);
            [(x * 7) as u8, (y * 11) as u8, (x * y) as u8, 255]
        })
        .collect()
}

#[test]
fn step_size_never_changes_the_output() {
    for (width, height) in [(37, 23), (1, 9), (9, 1), (2, 2)] {
        let source = image(width, height);
        for method in methods() {
            let plan = Plan::new(color_palette(), &method, 0.8, false).unwrap();
            let whole = plan.dither(&source, width, height);
            for rows in [1, 2, 5] {
                let mut out = vec![0; width * height];
                let mut job = plan.start(width, height);
                while !job.is_finished() {
                    assert!(!job.step(&source, &mut out, rows).is_empty());
                }
                assert!(job.step(&source, &mut out, rows).is_empty());
                assert_eq!(out, whole, "{method:?}, {rows} rows at a time");
            }
        }
    }
}

#[test]
fn zero_strength_only_picks_the_closest_color() {
    let source = image(40, 30);
    let plain = |m: &Method| Plan::new(color_palette(), m, 0.0, false).unwrap();
    let ordered = Method::Ordered(OrderedMatrix::bayer(8, 8).unwrap());
    let diffusion = Method::Diffusion {
        matrix: DiffusionMatrix::named("FloydSteinberg").unwrap(),
        serpentine: true,
    };
    assert_eq!(
        plain(&ordered).dither(&source, 40, 30),
        plain(&diffusion).dither(&source, 40, 30)
    );
}

#[test]
fn random_noise_has_the_expected_average() {
    // sRGB 188 is almost exactly half in linear light.
    let (width, height) = (200, 200);
    let source = [188, 188, 188, 255].repeat(width * height);
    for grayscale in [true, false] {
        let method = Method::Random {
            seed: 1,
            range: HALF,
        };
        let plan = Plan::new(gray_palette(), &method, 1.0, grayscale).unwrap();
        let out = plan.dither(&source, width, height);
        let white = out.iter().filter(|&&i| i == 1).count() as f64 / out.len() as f64;
        assert!(
            (0.48..0.52).contains(&white),
            "{white} white, grayscale {grayscale}"
        );
    }
}

#[test]
fn random_noise_depends_on_the_seed() {
    let source = image(32, 32);
    let with_seed = |seed| {
        let method = Method::Random { seed, range: HALF };
        Plan::new(color_palette(), &method, 1.0, false)
            .unwrap()
            .dither(&source, 32, 32)
    };
    assert_eq!(with_seed(3), with_seed(3));
    assert_ne!(with_seed(3), with_seed(4));
}

/// Guards against accidental changes, which would alter saved recipes.
#[test]
fn random_noise_is_stable() {
    let source = [188, 188, 188, 255].repeat(16);
    let method = Method::Random {
        seed: 1,
        range: HALF,
    };
    let out = Plan::new(gray_palette(), &method, 1.0, true)
        .unwrap()
        .dither(&source, 16, 1);
    assert_eq!(out, REFERENCE_NOISE);
}
const REFERENCE_NOISE: [u8; 16] = [1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 1, 1];

#[test]
fn invalid_numbers_are_rejected() {
    let bayer = Method::Ordered(OrderedMatrix::bayer(2, 2).unwrap());
    let error = Plan::new(gray_palette(), &bayer, f32::NAN, true).unwrap_err();
    assert_eq!(
        (error.code, error.field),
        (ErrorCode::InvalidRecipe, Some("strength"))
    );
    let range = RandomRange::Uniform {
        min: f32::NEG_INFINITY,
        max: 0.5,
    };
    assert!(
        Plan::new(
            gray_palette(),
            &Method::Random { seed: 0, range },
            1.0,
            true
        )
        .is_err()
    );
}
