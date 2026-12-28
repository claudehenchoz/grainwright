// SPDX-License-Identifier: GPL-3.0-or-later

use std::io::Cursor;

use ::image::codecs::gif::GifDecoder;
use ::image::{AnimationDecoder, DynamicImage, ImageDecoder, ImageError, ImageReader, Limits};

use crate::image::check_size;
use crate::{Error, ErrorCode, Image};

/// Enough for the largest allowed image with four 32-bit channels.
const MAX_ALLOC: u64 = 1 << 30;

/// An opened file.
#[derive(Debug, Clone)]
pub struct Decoded {
    /// The image, or the first frame of an animation.
    pub image: Image,
    /// Number of frames in an animated GIF, otherwise 1.
    pub animation_frames: usize,
}

/// Opens a PNG, JPEG, GIF, BMP, TIFF, or WebP file. The format is detected from
/// the data.
pub fn decode(bytes: &[u8], apply_exif: bool) -> Result<Decoded, Error> {
    let mut limits = Limits::no_limits();
    limits.max_alloc = Some(MAX_ALLOC);
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| failed(ImageError::IoError(e)))?;
    reader.limits(limits);
    let format = reader.format();
    let mut decoder = reader.into_decoder().map_err(failed)?;
    let (width, height) = decoder.dimensions();
    check_size(width as usize, height as usize)?;
    // An unreadable orientation is no reason to reject the image.
    let orientation = apply_exif.then(|| decoder.orientation().ok()).flatten();
    let mut image = DynamicImage::from_decoder(decoder).map_err(failed)?;
    if let Some(orientation) = orientation {
        image.apply_orientation(orientation);
    }
    let animation_frames = match format {
        Some(::image::ImageFormat::Gif) => count_frames(bytes),
        _ => 1,
    };
    Ok(Decoded {
        image: from_rgba(image.into_rgba8())?,
        animation_frames,
    })
}

/// One frame of an animated GIF, combined with the frames before it.
#[derive(Debug, Clone)]
pub struct AnimationFrame {
    /// The whole picture as it is shown.
    pub image: Image,
    /// How long it is shown, in hundredths of a second.
    pub delay_cs: u32,
}

/// Reads the frames of a GIF in order, one at a time.
pub fn decode_animation(
    bytes: &[u8],
) -> Result<impl Iterator<Item = Result<AnimationFrame, Error>> + '_, Error> {
    let decoder = GifDecoder::new(Cursor::new(bytes)).map_err(failed)?;
    let (width, height) = decoder.dimensions();
    check_size(width as usize, height as usize)?;
    Ok(decoder.into_frames().map(|frame| {
        let frame = frame.map_err(failed)?;
        let (numerator, denominator) = frame.delay().numer_denom_ms();
        let delay_cs = numerator / denominator / 10;
        Ok(AnimationFrame {
            image: from_rgba(frame.into_buffer())?,
            delay_cs,
        })
    }))
}

/// Counts frames without decoding their pixels. Stops at the first damaged one.
fn count_frames(bytes: &[u8]) -> usize {
    let mut options = gif::DecodeOptions::new();
    options.skip_frame_decoding(true);
    let Ok(mut decoder) = options.read_info(bytes) else {
        return 1;
    };
    let mut count = 0;
    while let Ok(Some(_)) = decoder.next_frame_info() {
        count += 1;
    }
    count.max(1)
}

fn from_rgba(image: ::image::RgbaImage) -> Result<Image, Error> {
    let (width, height) = image.dimensions();
    Image::new(width as usize, height as usize, image.into_raw())
}

fn failed(error: ImageError) -> Error {
    match error {
        ImageError::Unsupported(_) => Error::new(
            ErrorCode::UnsupportedFormat,
            "This file type is not supported. Use PNG, JPEG, GIF, BMP, TIFF, or WebP.",
        ),
        ImageError::Limits(_) => Error::new(
            ErrorCode::ImageTooLarge,
            "This image needs too much memory to open.",
        ),
        _ => Error::new(
            ErrorCode::DecodeFailed,
            "This image is damaged and cannot be opened.",
        ),
    }
}
