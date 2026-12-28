// SPDX-License-Identifier: GPL-3.0-or-later

//! Compares whole files with ones made by didder: every pipeline stage, PNG,
//! GIF, and animations. `tools/fixtures/generate.sh` creates them from
//! `pipeline.tsv`.
//!
//! Grainwright picks other colors from an image than didder does, so those cases
//! use the colors in didder's file.

mod common;

use std::{collections::BTreeSet, fs};

use common::{difference, fixture};
use grainwright_core::{
    AnimationWriter, Image, PaletteSource, PngCompression, Recipe, decode, frame_delay,
};
use serde_json::Value;

/// Everything a viewer would see in a file.
struct Contents {
    size: (usize, usize),
    frames: Vec<(Vec<u8>, u32)>,
    repeat: Option<gif::Repeat>,
}

fn contents(file: &[u8]) -> Contents {
    let Ok(mut decoder) = gif::DecodeOptions::new().read_info(file) else {
        let image = decode(file, true).unwrap().image;
        return Contents {
            size: (image.width(), image.height()),
            frames: vec![(image.rgba().to_vec(), 0)],
            repeat: None,
        };
    };
    while decoder.next_frame_info().unwrap().is_some() {}
    let frames: Vec<_> = grainwright_core::decode_animation(file)
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(decode(file, true).unwrap().animation_frames(), frames.len());
    let first: &Image = &frames[0].image;
    Contents {
        size: (first.width(), first.height()),
        repeat: (frames.len() > 1).then(|| decoder.repeat()),
        frames: frames
            .iter()
            .map(|f| (f.image.rgba().to_vec(), f.delay_cs))
            .collect(),
    }
}

fn recipe(changes: &str) -> Recipe {
    let mut json: Value = serde_json::from_str(&Recipe::default().to_json()).unwrap();
    let changes: Value = serde_json::from_str(changes).unwrap();
    for (key, value) in changes.as_object().unwrap() {
        json[key] = value.clone();
    }
    Recipe::from_json(&json.to_string()).unwrap()
}

fn check(file: &str, inputs: &str, animation: &str, recipe: &Recipe) -> Result<(), String> {
    let expected = contents(&fs::read(fixture(&format!("didder/output/{file}"))).unwrap());
    let frames: Vec<_> = (0..)
        .zip(inputs.split(','))
        .map(|(i, input)| {
            let mut recipe = recipe.clone();
            if let PaletteSource::Auto { .. } = recipe.palette {
                let (pixels, _) = &expected.frames[i as usize];
                let colors: BTreeSet<_> = pixels.chunks(4).map(|p| [p[0], p[1], p[2]]).collect();
                recipe.palette = PaletteSource::Fixed {
                    colors: colors.into_iter().collect(),
                };
            }
            let bytes = fs::read(fixture(&format!("didder/input/{input}.png"))).unwrap();
            recipe
                .render(&decode(&bytes, true).unwrap().image, i)
                .unwrap()
        })
        .collect();
    let actual = if let Some((fps, plays)) = animation.split_once(' ') {
        let delay = frame_delay(fps.parse().unwrap()).unwrap();
        let plays = plays.parse().unwrap();
        let mut writer = AnimationWriter::new(&frames[0], delay, plays, recipe.upscale).unwrap();
        for frame in &frames[1..] {
            writer.push(frame, delay).unwrap();
        }
        writer.finish()
    } else if file.ends_with(".gif") {
        frames[0].to_gif(recipe.upscale).unwrap()
    } else {
        frames[0]
            .to_png(recipe.upscale, PngCompression::Default)
            .unwrap()
    };

    let actual = contents(&actual);
    if actual.size != expected.size {
        return Err(format!(
            "size {:?} instead of {:?}",
            actual.size, expected.size
        ));
    }
    if actual.repeat != expected.repeat {
        return Err(format!(
            "{:?} instead of {:?}",
            actual.repeat, expected.repeat
        ));
    }
    if actual.frames.len() != expected.frames.len() {
        return Err(format!("{} frames", actual.frames.len()));
    }
    for (i, (a, e)) in actual.frames.iter().zip(&expected.frames).enumerate() {
        if a.1 != e.1 {
            return Err(format!("frame {i}: delay {} instead of {}", a.1, e.1));
        }
        if let Some(d) = difference(actual.size.0, &a.0, &e.0) {
            return Err(format!("frame {i}: {d}"));
        }
    }
    Ok(())
}

#[test]
fn matches_didder() {
    let cases = fs::read_to_string(fixture("didder/pipeline.tsv")).unwrap();
    let mut failures = Vec::new();
    let mut count = 0;
    for line in cases.lines().filter(|l| !l.starts_with('#')) {
        let fields: Vec<&str> = line.split('\t').collect();
        let [file, inputs, _, _, _, animation, changes] = fields[..] else {
            panic!("bad line: {line}");
        };
        if let Err(e) = check(file, inputs, animation, &recipe(changes)) {
            failures.push(format!("{file}: {e}"));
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
