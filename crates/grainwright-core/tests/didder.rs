// SPDX-License-Identifier: GPL-3.0-or-later

//! Compares output with images made by didder. `tools/fixtures/generate.sh`
//! creates them from `cases.tsv`.

mod common;

use common::{difference, fixture, read_png, render};
use grainwright_core::{DiffusionMatrix, Method, OrderedMatrix, Palette, Rgb, Rgba};

fn colors(list: &str) -> Vec<Rgb> {
    list.split(',')
        .map(|hex| {
            let v = u32::from_str_radix(hex, 16).unwrap();
            [(v >> 16) as u8, (v >> 8) as u8, v as u8]
        })
        .collect()
}

fn method(command: &str) -> Method {
    let words: Vec<&str> = command.split(' ').collect();
    match words[..] {
        ["bayer", size] => {
            let (x, y) = size.split_once('x').unwrap();
            Method::Ordered(OrderedMatrix::bayer(x.parse().unwrap(), y.parse().unwrap()).unwrap())
        }
        ["odm", name] => Method::Ordered(OrderedMatrix::named(name).unwrap()),
        ["edm", name] => Method::Diffusion {
            matrix: DiffusionMatrix::named(name).unwrap(),
            serpentine: false,
        },
        ["edm", "-s", name] => Method::Diffusion {
            matrix: DiffusionMatrix::named(name).unwrap(),
            serpentine: true,
        },
        _ => panic!("unknown command: {command}"),
    }
}

#[test]
fn matches_didder() {
    let cases = std::fs::read_to_string(fixture("didder/cases.tsv")).unwrap();
    let mut failures = Vec::new();
    let mut count = 0;
    for line in cases.lines().filter(|l| !l.starts_with('#')) {
        let fields: Vec<&str> = line.split('\t').collect();
        let [name, input, palette, recolor, strength, command] = fields[..] else {
            panic!("bad line: {line}");
        };
        let image = read_png(&fixture(&format!("didder/input/{input}.png")));
        let expected = read_png(&fixture(&format!("didder/output/{name}.png")));
        let recolor: Option<Vec<Rgba>> = (recolor != "-").then(|| {
            colors(recolor)
                .into_iter()
                .map(|[r, g, b]| [r, g, b, 255])
                .collect()
        });
        let actual = render(
            &image,
            &Palette::new(&colors(palette)).unwrap(),
            recolor.as_deref(),
            &method(command),
            strength.parse().unwrap(),
        );
        if let Some(d) = difference(image.width, &actual, &expected.rgba) {
            failures.push(format!("{name}: {d}"));
        }
        count += 1;
    }
    assert!(count > 0, "there are no cases");
    assert!(
        failures.is_empty(),
        "{} of {count} differ:\n{}",
        failures.len(),
        failures.join("\n")
    );
}
