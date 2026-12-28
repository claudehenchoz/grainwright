// SPDX-License-Identifier: GPL-3.0-or-later

use crate::{Error, ErrorCode};

const MAX_SIDE: usize = 32_767;
const MAX_PIXELS: usize = 64_000_000;

/// An 8-bit sRGB image with alpha that is not premultiplied.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Image {
    pub(crate) width: usize,
    pub(crate) height: usize,
    pub(crate) rgba: Vec<u8>,
}

impl Image {
    /// Wraps RGBA pixels.
    ///
    /// # Panics
    ///
    /// If `rgba` does not have 4 bytes per pixel.
    pub fn new(width: usize, height: usize, rgba: Vec<u8>) -> Result<Self, Error> {
        check_size(width, height)?;
        assert_eq!(rgba.len(), width * height * 4, "image data size");
        Ok(Self {
            width,
            height,
            rgba,
        })
    }

    /// Width in pixels.
    pub fn width(&self) -> usize {
        self.width
    }

    /// Height in pixels.
    pub fn height(&self) -> usize {
        self.height
    }

    /// All pixels, row by row, with 4 bytes each.
    pub fn rgba(&self) -> &[u8] {
        &self.rgba
    }

    pub(crate) fn pixels(&self) -> &[[u8; 4]] {
        self.rgba.as_chunks().0
    }

    pub(crate) fn pixels_mut(&mut self) -> &mut [[u8; 4]] {
        self.rgba.as_chunks_mut().0
    }
}

/// Rejects images that are empty or above the limits. Call this before
/// allocating memory for one.
pub fn check_size(width: usize, height: usize) -> Result<(), Error> {
    if width == 0 || height == 0 {
        return Err(Error::new(ErrorCode::DecodeFailed, "This image is empty."));
    }
    let fits = width <= MAX_SIDE && height <= MAX_SIDE && width * height <= MAX_PIXELS;
    if !fits {
        return Err(Error::new(
            ErrorCode::ImageTooLarge,
            format!(
                "This image is {} x {} pixels. The limit is 64 megapixels and 32,767 pixels per \
                 side.",
                thousands(width),
                thousands(height)
            ),
        ));
    }
    Ok(())
}

fn thousands(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn size_limits() {
        assert!(check_size(8000, 8000).is_ok());
        assert!(check_size(32_767, 1).is_ok());
        assert!(check_size(32_768, 1).is_err());
        assert!(check_size(0, 5).is_err());
        assert!(check_size(usize::MAX, usize::MAX).is_err());
        let error = check_size(9000, 9000).unwrap_err();
        assert!(
            error
                .message
                .starts_with("This image is 9,000 x 9,000 pixels.")
        );
        assert_eq!(
            [1, 999, 1000, 1_234_567].map(thousands),
            ["1", "999", "1,000", "1,234,567"]
        );
    }
}
