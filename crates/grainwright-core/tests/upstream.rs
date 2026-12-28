// SPDX-License-Identifier: GPL-3.0-or-later

//! Compares output with the reference images in the `dither` repository. The
//! cases are the same as in its own tests.
//!
//! The "peppers" photo has no stated license, so it and the images made from it
//! are not in this repository. The first run downloads them with `curl` and
//! keeps them in the target folder.

mod common;

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

use common::{difference, fixture, read_png, render};
use grainwright_core::{DiffusionMatrix, Method, OrderedMatrix, Palette, Rgb, matrices};

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
const RED: Rgb = [255, 0, 0];
const GREEN: Rgb = [0, 255, 0];
const BLUE: Rgb = [0, 0, 255];
const YELLOW: Rgb = [255, 255, 0];

const COLOR_PALETTES: [(&str, &[Rgb]); 2] = [
    ("red-green-black", &[RED, GREEN, BLACK]),
    ("red-green-yellow-black", &[RED, GREEN, YELLOW, BLACK]),
];

/// Matrices upstream tested on the peppers photo, with the names in its files.
const PEPPERS_DIFFUSION: [(&str, &str); 4] = [
    ("Simple2D", "simpled2d"),
    ("FloydSteinberg", "floyd-steinberg"),
    ("JarvisJudiceNinke", "jarvis-judice-ninke"),
    ("Atkinson", "atkinson"),
];

const UPSTREAM: &str = "https://raw.githubusercontent.com/makew0rld/dither/6055917d26e6c795c9d892764ac6763890b985a5/images";

/// Returns the folder with the peppers images, downloading them if needed.
fn peppers() -> &'static Path {
    static FOLDER: OnceLock<PathBuf> = OnceLock::new();
    FOLDER.get_or_init(|| {
        let folder = Path::new(env!("CARGO_TARGET_TMPDIR")).join("peppers-6055917");
        if folder.exists() {
            return folder;
        }
        // Downloads go to a temporary folder first, so an interrupted run
        // never leaves an incomplete set behind.
        let partial = folder.with_extension(format!("partial-{}", std::process::id()));
        let mut urls = vec![format!("{UPSTREAM}/input/peppers.png")];
        for (palette, _) in COLOR_PALETTES {
            urls.push(format!("{UPSTREAM}/output/bayer_16x16_{palette}.png"));
            urls.extend(
                PEPPERS_DIFFUSION
                    .map(|(_, file)| format!("{UPSTREAM}/output/edm_peppers_{file}_{palette}.png")),
            );
        }
        let status = Command::new("curl")
            .args([
                "--fail",
                "--silent",
                "--show-error",
                "--location",
                "--retry",
                "3",
            ])
            .args([
                "--parallel",
                "--create-dirs",
                "--remote-name-all",
                "--output-dir",
            ])
            .arg(&partial)
            .args(&urls)
            .status()
            .expect("this test needs curl to download the peppers images");
        assert!(
            status.success(),
            "could not download the peppers images: {status}"
        );
        if std::fs::rename(&partial, &folder).is_err() {
            // Another test run finished first.
            assert!(folder.exists(), "could not store the peppers images");
            let _ = std::fs::remove_dir_all(&partial);
        }
        folder
    })
}

fn check(input: &str, expected: &str, palette: &[Rgb], method: &Method, strength: f32) {
    let (input, expected_image) = if input == "peppers" {
        (
            peppers().join("peppers.png"),
            peppers().join(format!("{expected}.png")),
        )
    } else {
        (
            fixture(&format!("upstream/input/{input}.png")),
            fixture(&format!("upstream/output/{expected}.png")),
        )
    };
    let input = read_png(&input);
    let expected_image = read_png(&expected_image);
    let actual = render(
        &input,
        &Palette::new(palette).unwrap(),
        None,
        method,
        strength,
    );
    if let Some(d) = difference(input.width, &actual, &expected_image.rgba) {
        panic!("{expected}: {d}");
    }
}

fn bayer(x: u32, y: u32) -> Method {
    Method::Ordered(OrderedMatrix::bayer(x, y).unwrap())
}

fn diffusion(name: &str, serpentine: bool) -> Method {
    Method::Diffusion {
        matrix: DiffusionMatrix::named(name).unwrap(),
        serpentine,
    }
}

#[test]
fn bayer_grayscale() {
    for (x, y) in [(2, 2), (4, 4), (8, 8), (16, 16), (16, 8)] {
        let expected = format!("bayer_{x}x{y}_gradient");
        check("gradient", &expected, &[BLACK, WHITE], &bayer(x, y), 1.0);
    }
}

#[test]
fn bayer_color() {
    for (name, palette) in COLOR_PALETTES {
        check(
            "peppers",
            &format!("bayer_16x16_{name}"),
            palette,
            &bayer(16, 16),
            1.0,
        );
    }
}

#[test]
fn ordered_matrices() {
    for table in matrices::ORDERED {
        let expected = match table.id {
            "ClusteredDotDiagonal16x16" => "ClusteredDotDiagonal16x16_gradient",
            id => id,
        };
        let method = Method::Ordered(OrderedMatrix::named(table.id).unwrap());
        check("gradient", expected, &[BLACK, WHITE], &method, 1.0);
    }
}

#[test]
fn diffusion_grayscale() {
    for (name, expected, serpentine, strength) in [
        ("Simple2D", "edm_simple2d", false, 1.0),
        ("FloydSteinberg", "edm_floyd-steinberg", false, 1.0),
        ("JarvisJudiceNinke", "edm_jarvis-judice-ninke", false, 1.0),
        ("Atkinson", "edm_atkinson", false, 1.0),
        ("Simple2D", "edm_simple2d_serpentine", true, 1.0),
        (
            "FloydSteinberg",
            "edm_floyd-steinberg_serpentine",
            true,
            1.0,
        ),
        // The file name says 02, but upstream's test uses a strength of 0.5.
        (
            "FloydSteinberg",
            "edm_floyd-steinberg_strength_02",
            false,
            0.5,
        ),
    ] {
        check(
            "gradient",
            expected,
            &[BLACK, WHITE],
            &diffusion(name, serpentine),
            strength,
        );
    }
}

#[test]
fn diffusion_color() {
    for (palette_name, palette) in COLOR_PALETTES {
        for (name, file) in PEPPERS_DIFFUSION {
            let expected = format!("edm_peppers_{file}_{palette_name}");
            check("peppers", &expected, palette, &diffusion(name, false), 1.0);
        }
    }
}

#[test]
fn transparent_image() {
    let palette = [BLACK, WHITE, RED, GREEN, BLUE];
    check("dice", "alpha_bayer", &palette, &bayer(4, 4), 1.0);
    check(
        "dice",
        "alpha_floyd-steinberg",
        &palette,
        &diffusion("FloydSteinberg", false),
        1.0,
    );
}
