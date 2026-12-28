// SPDX-License-Identifier: GPL-3.0-or-later

//! Prints a checksum of the native output for every case the browser benchmark
//! verifies, as JSON. The cases and image are the same as in
//! `web/bench/worker.js`.

use grainwright_core::{
    DiffusionMatrix, Image, Method, OrderedMatrix, Palette, Plan, PngCompression, RandomRange,
    Recipe, Rgba, composite, matrices,
};
use serde_json::{Map, Value};

const WIDTH: usize = 317;
const HEIGHT: usize = 211;

fn image(gray: bool) -> Vec<u8> {
    (0..WIDTH * HEIGHT)
        .flat_map(|i| {
            let (x, y) = (i % WIDTH, i / WIDTH);
            let v = [x * 7 + y, y * 11, x * y];
            let v = if gray { [v[0] + v[1]; 3] } else { v };
            [v[0] as u8, v[1] as u8, v[2] as u8, 255]
        })
        .collect()
}

/// 32-bit FNV-1a.
fn checksum(bytes: &[u8]) -> u32 {
    bytes.iter().fold(0x811C_9DC5, |hash, &b| {
        (hash ^ u32::from(b)).wrapping_mul(0x0100_0193)
    })
}

/// Recipes for the whole pipeline, as changes to the default one.
const RECIPES: [&str; 4] = [
    r#"{"palette": {"kind": "auto", "count": 16}, "saturation": 35, "contrast": -20, "brightness": 7.5}"#,
    r#"{"resize": {"width": 120, "height": null}, "grayscale": true, "contrast": 40, "upscale": 3}"#,
    r#"{"resize": {"width": null, "height": 400}, "palette": {"kind": "auto", "count": 256}, "method": {"kind": "bayer", "x": 8, "y": 8}}"#,
    r#"{"recolor": [[20, 10, 60, 90], [255, 230, 180, 255]], "saturation": -100}"#,
];

/// Covers the pixels, the PNG file, and the GIF file.
fn recipe_checksum(source: &Image, changes: &str) -> (String, u32) {
    let mut json: Value = serde_json::from_str(&Recipe::default().to_json()).unwrap();
    let changes: Value = serde_json::from_str(changes).unwrap();
    for (key, value) in changes.as_object().unwrap() {
        json[key] = value.clone();
    }
    let json = json.to_string();
    let recipe = Recipe::from_json(&json).unwrap();
    let output = recipe.render(source, 0).unwrap();
    let mut bytes = output.rgba();
    bytes.extend(
        output
            .to_png(recipe.upscale, PngCompression::Default)
            .unwrap(),
    );
    bytes.extend(output.to_gif(recipe.upscale).unwrap());
    (format!("recipe {json}"), checksum(&bytes))
}

fn main() {
    let mut methods = vec![
        (
            "random".to_string(),
            Method::Random {
                seed: 7,
                range: RandomRange::Uniform {
                    min: -0.5,
                    max: 0.5,
                },
            },
        ),
        (
            "bayer 16x4".to_string(),
            Method::Ordered(OrderedMatrix::bayer(16, 4).unwrap()),
        ),
    ];
    for t in matrices::ORDERED {
        let method = Method::Ordered(OrderedMatrix::named(t.id).unwrap());
        methods.push((format!("ordered {}", t.id), method));
    }
    for t in matrices::DIFFUSION {
        let matrix = DiffusionMatrix::named(t.id).unwrap();
        methods.push((
            format!("diffusion {}", t.id),
            Method::Diffusion {
                matrix,
                serpentine: true,
            },
        ));
    }

    let mut results = Map::new();
    for (kind, gray, colors) in [
        ("gray", true, vec![[0; 3], [90; 3], [255; 3]]),
        (
            "color",
            false,
            vec![[0; 3], [200, 30, 40], [20, 180, 60], [240, 240, 200]],
        ),
    ] {
        let source = image(gray);
        let palette = Palette::new(&colors).unwrap();
        let rgba: Vec<Rgba> = colors.iter().map(|&[r, g, b]| [r, g, b, 255]).collect();
        for (name, method) in &methods {
            let plan = Plan::new(palette.clone(), method, 0.8, gray).unwrap();
            let indices = plan.dither(&source, WIDTH, HEIGHT);
            let mut out = vec![0; source.len()];
            composite(&indices, &source, &rgba, &mut out);
            results.insert(format!("{kind} {name}"), checksum(&out).into());
        }
    }
    let source = Image::new(WIDTH, HEIGHT, image(false)).unwrap();
    for changes in RECIPES {
        let (name, checksum) = recipe_checksum(&source, changes);
        results.insert(name, checksum.into());
    }
    println!("{}", Value::Object(results));
}
