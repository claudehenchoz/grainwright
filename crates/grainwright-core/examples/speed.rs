// SPDX-License-Identifier: GPL-3.0-or-later

//! Rough native timing: `cargo run --release --example speed`.

use std::time::Instant;

use grainwright_core::{DiffusionMatrix, Method, OrderedMatrix, Palette, Plan};

fn main() {
    let gray = Palette::new(&[[0; 3], [255; 3]]).unwrap();
    let mut value = 31u8;
    let sixteen: Vec<_> = (0..16)
        .map(|_| {
            [(); 3].map(|()| {
                value = value.wrapping_add(89);
                value
            })
        })
        .collect();
    let color = Palette::new(&sixteen).unwrap();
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
        for (kind, palette) in [("2 grays", &gray), ("16 colors", &color)] {
            let is_gray = palette.is_gray();
            let source: Vec<u8> = (0..width * height)
                .flat_map(|i| {
                    let (x, y) = ((i % width) as f32, (i / width) as f32);
                    let v =
                        128.0 + 90.0 * (x / 97.0).sin() * (y / 61.0).cos() + (i * 31 % 23) as f32;
                    let ramp = x / width as f32 * 255.0;
                    let rgb = if is_gray {
                        [v; 3]
                    } else {
                        [v, 255.0 - v * 0.7, ramp]
                    };
                    [rgb[0] as u8, rgb[1] as u8, rgb[2] as u8, 255]
                })
                .collect();
            for (name, method) in &methods {
                let plan = Plan::new(palette.clone(), method, 1.0, is_gray).unwrap();
                let mut times: Vec<f64> = (0..5)
                    .map(|_| {
                        let start = Instant::now();
                        std::hint::black_box(plan.dither(&source, width, height));
                        start.elapsed().as_secs_f64() * 1000.0
                    })
                    .collect();
                times.sort_by(f64::total_cmp);
                println!(
                    "{width}x{height} {kind:9} {name:15} {:5.0} ms median, {:5.0} ms fastest",
                    times[2], times[0]
                );
            }
        }
    }
}
