// SPDX-License-Identifier: GPL-3.0-or-later

//! Prints a checksum of the native output for every case the browser benchmark
//! verifies, as JSON. The cases and image are the same as in
//! `web/bench/worker.js`.

use grainwright_core::{
    DiffusionMatrix, Method, OrderedMatrix, Palette, Plan, RandomRange, Rgba, composite, matrices,
};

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

    let mut lines = Vec::new();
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
            lines.push(format!("  \"{kind} {name}\": {}", checksum(&out)));
        }
    }
    println!("{{\n{}\n}}", lines.join(",\n"));
}
