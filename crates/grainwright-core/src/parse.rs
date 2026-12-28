// SPDX-License-Identifier: GPL-3.0-or-later

//! Reading colors and matrices typed by the user.

use serde::Deserialize;

use crate::{DiffusionMatrix, Error, ErrorCode, OrderedMatrix, Rgba, names};

/// Reads colors separated by whitespace, such as `25,200,150 #D24242 135 red`.
///
/// `r,g,b,a` is accepted only if `allow_alpha` is set.
pub fn parse_palette(text: &str, allow_alpha: bool) -> Result<Vec<Rgba>, Error> {
    text.split_whitespace()
        .map(|word| {
            parse_color(word, allow_alpha).ok_or_else(|| {
                Error::new(
                    ErrorCode::InvalidColor,
                    format!(
                        "\"{word}\" is not a color. Use a hex code, red,green,blue numbers, a \
                         gray from 0 to 255, or a color name."
                    ),
                )
            })
        })
        .collect()
}

fn parse_color(word: &str, allow_alpha: bool) -> Option<Rgba> {
    // `parse` alone would also accept a leading plus sign.
    let number = |s: &str| {
        s.bytes()
            .all(|b| b.is_ascii_digit())
            .then(|| s.parse::<u8>().ok())?
    };
    if word.contains(',') {
        let parts = word.split(',').map(number).collect::<Option<Vec<u8>>>()?;
        return match parts[..] {
            [r, g, b] => Some([r, g, b, 255]),
            [r, g, b, a] if allow_alpha => Some([r, g, b, a]),
            _ => None,
        };
    }
    let opaque = |[r, g, b]: [u8; 3]| [r, g, b, 255];
    let digits = word.strip_prefix('#');
    if let Some(color) = hex(digits.unwrap_or(word)) {
        return Some(opaque(color));
    }
    if let Some(short) = digits {
        // `#rgb` needs the sign, because `135` is a gray.
        return (short.len() == 3)
            .then(|| hex(&short.chars().flat_map(|c| [c, c]).collect::<String>()))?
            .map(opaque);
    }
    number(word)
        .map(|v| [v, v, v, 255])
        .or_else(|| names::find(word).map(opaque))
}

fn hex(digits: &str) -> Option<[u8; 3]> {
    if digits.len() != 6 || !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let [_, r, g, b] = u32::from_str_radix(digits, 16).ok()?.to_be_bytes();
    Some([r, g, b])
}

/// didder's JSON format for ordered matrices.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct OrderedJson {
    matrix: Vec<Vec<u32>>,
    max: u32,
}

impl OrderedMatrix {
    /// Reads `{"matrix": [[...]], "max": n}`.
    pub fn from_json(json: &str) -> Result<Self, Error> {
        let parsed: OrderedJson = serde_json::from_str(json).map_err(|e| {
            Error::matrix(format!(
                "Expected {{\"matrix\": [[0, 1], [2, 3]], \"max\": 4}} with whole numbers: {e}."
            ))
        })?;
        Self::new(&parsed.matrix, parsed.max)
    }
}

impl DiffusionMatrix {
    /// Reads a two-dimensional array.
    pub fn from_json(json: &str) -> Result<Self, Error> {
        let rows: Vec<Vec<f32>> = serde_json::from_str(json).map_err(|e| {
            Error::matrix(format!(
                "Expected rows of numbers like [[0, 0.5], [0.5, 0]]: {e}."
            ))
        })?;
        Self::new(&rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_every_color_format() {
        // The example from didder's manual, plus our own `#rgb`.
        let colors = parse_palette("23,230,100 D24242\n135 forestGreen #fA0 #000000", false);
        assert_eq!(
            colors.unwrap(),
            [
                [23, 230, 100, 255],
                [0xD2, 0x42, 0x42, 255],
                [135, 135, 135, 255],
                [34, 139, 34, 255],
                [255, 170, 0, 255],
                [0, 0, 0, 255],
            ]
        );
        assert_eq!(parse_palette("1,2,3,4", true).unwrap(), [[1, 2, 3, 4]]);
        assert_eq!(parse_palette("  ", true).unwrap(), Vec::<Rgba>::new());
    }

    #[test]
    fn rejects_what_is_not_a_color() {
        for text in [
            "256", "1,2", "1,2,300", "1,2,3,4", "#12", "#135x", "nope", "+5", "1,,2", "é",
        ] {
            let error = parse_palette(text, false).unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidColor, "{text}");
            assert!(error.message.contains(text));
        }
    }

    #[test]
    fn reads_matrices() {
        let m = OrderedMatrix::from_json(r#"{"matrix": [[0, 3], [2, 1]], "max": 4}"#).unwrap();
        assert_eq!(m, OrderedMatrix::bayer(2, 2).unwrap());
        let m = DiffusionMatrix::from_json("[[0, 0.5], [0.5, 0]]").unwrap();
        assert_eq!(m, DiffusionMatrix::named("Simple2D").unwrap());
        for bad in [
            "",
            "[]",
            r#"{"matrix": [[-1]], "max": 4}"#,
            r#"{"matrix": [[1]]}"#,
        ] {
            let error = OrderedMatrix::from_json(bad).unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidMatrix, "{bad}");
        }
        assert!(DiffusionMatrix::from_json("[[1, 2], [3]]").is_err());
    }
}
