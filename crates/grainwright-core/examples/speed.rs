// SPDX-License-Identifier: GPL-3.0-or-later

//! Rough native timing: `cargo run --release --example speed`.

use std::time::Instant;

use grainwright_core::{DiffusionMatrix, Method, OrderedMatrix, Palette, Plan};

fn main() {
    let palette = Palette::new(&[[0; 3], [255; 3]]).unwrap();
    let methods = [
        (
            "Bayer 8x8",
            Method::Ordered(OrderedMatrix::bayer(8, 8).unwrap()),
        ),
        (
            "Floyd-Steinberg",
            Method::Diffusion {
                matrix: DiffusionMatrix::named("FloydSteinberg").unwrap(),
                serpentine: true,
            },
        ),
    ];
    for (width, height) in [(1920, 1080), (4000, 3000)] {
        let source: Vec<u8> = (0..width * height)
            .flat_map(|i| [(i % width / 16) as u8; 3].into_iter().chain([255]))
            .collect();
        for (name, method) in &methods {
            let plan = Plan::new(palette.clone(), method, 1.0, true).unwrap();
            let mut times: Vec<f64> = (0..7)
                .map(|_| {
                    let start = Instant::now();
                    std::hint::black_box(plan.dither(&source, width, height));
                    start.elapsed().as_secs_f64() * 1000.0
                })
                .collect();
            times.sort_by(f64::total_cmp);
            println!("{width}x{height} {name}: {:.0} ms (median of 7)", times[3]);
        }
    }
}
