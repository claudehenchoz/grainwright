// SPDX-License-Identifier: GPL-3.0-or-later

//! Opening files of every supported type, and writing PNG and GIF files that
//! read back as the same pixels.

use std::io::Cursor;

use grainwright_core::{
    AnimationWriter, ErrorCode, Image, PngCompression, Rendered, Rgba, decode, decode_animation,
    frame_delay,
};
use image::codecs::jpeg::JpegEncoder;
use image::{DynamicImage, ImageEncoder, ImageFormat, RgbaImage};

fn sample(alpha: impl Fn(usize) -> u8) -> Image {
    let (w, h) = (13, 7);
    let pixels = (0..w * h).flat_map(|i| [(i * 19) as u8, (i * 7) as u8, (i * 3) as u8, alpha(i)]);
    Image::new(w, h, pixels.collect()).unwrap()
}

fn dynamic(image: &Image) -> DynamicImage {
    let (w, h) = (image.width() as u32, image.height() as u32);
    RgbaImage::from_raw(w, h, image.rgba().to_vec())
        .unwrap()
        .into()
}

fn write(image: &DynamicImage, format: ImageFormat) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    image.write_to(&mut out, format).unwrap();
    out.into_inner()
}

fn code<T>(result: Result<T, grainwright_core::Error>) -> ErrorCode {
    result.err().expect("this should fail").code
}

#[test]
fn opens_lossless_formats_exactly() {
    let translucent = sample(|i| (i * 2) as u8);
    for format in [
        ImageFormat::Png,
        ImageFormat::Tiff,
        ImageFormat::WebP,
        ImageFormat::Bmp,
    ] {
        let decoded = decode(&write(&dynamic(&translucent), format), true).unwrap();
        assert_eq!(decoded.image, translucent, "{format:?}");
        assert_eq!(decoded.animation_frames(), 1);
    }
    let gray = dynamic(&sample(|_| 255)).into_luma16();
    let decoded = decode(&write(&gray.into(), ImageFormat::Png), true)
        .unwrap()
        .image;
    assert!(
        decoded
            .rgba()
            .as_chunks::<4>()
            .0
            .iter()
            .all(|p| p[0] == p[1] && p[3] == 255)
    );
}

#[test]
fn applies_exif_orientation_only_when_asked() {
    // A minimal EXIF block that says "rotate 90 degrees clockwise".
    let exif = [
        b"II*\0\x08\0\0\0\x01\0".as_slice(),
        &[0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0],
        &[0; 4],
    ]
    .concat();
    // Left half black, right half white.
    let picture =
        image::RgbImage::from_fn(32, 16, |x, _| image::Rgb([if x < 16 { 0 } else { 255 }; 3]));
    let mut file = Vec::new();
    let mut encoder = JpegEncoder::new_with_quality(&mut file, 95);
    encoder.set_exif_metadata(exif).unwrap();
    encoder.encode_image(&picture).unwrap();

    let turned = decode(&file, true).unwrap().image;
    assert_eq!((turned.width(), turned.height()), (16, 32));
    // The left side is now at the top.
    assert!(turned.rgba()[0] < 40 && turned.rgba()[31 * 16 * 4] > 215);
    let plain = decode(&file, false).unwrap().image;
    assert_eq!((plain.width(), plain.height()), (32, 16));
}

#[test]
fn bad_files_are_errors() {
    assert_eq!(code(decode(b"", true)), ErrorCode::UnsupportedFormat);
    assert_eq!(
        code(decode(b"<svg xmlns='http://www.w3.org/2000/svg'/>", true)),
        ErrorCode::UnsupportedFormat
    );
    // The start of an AVIF file.
    assert_eq!(
        code(decode(b"\0\0\0\x1cftypavif\0\0\0\0avifmif1", true)),
        ErrorCode::UnsupportedFormat
    );

    let image = dynamic(&sample(|_| 255));
    let image = DynamicImage::from(image.into_rgb8());
    let formats = [
        ImageFormat::Png,
        ImageFormat::Tiff,
        ImageFormat::WebP,
        ImageFormat::Bmp,
        ImageFormat::Gif,
        ImageFormat::Jpeg,
    ];
    for format in formats {
        let file = write(&image, format);
        // Cut or altered anywhere, the file must not cause a panic.
        for end in 0..file.len() {
            let _ = decode(&file[..end], true);
            let mut altered = file.clone();
            altered[end] ^= 0xFF;
            let _ = decode(&altered, true);
        }
        assert!(decode(&file[..20], true).is_err(), "{format:?}");
    }
}

#[test]
fn huge_images_are_rejected_from_the_header() {
    let mut header = Vec::new();
    let mut encoder = png::Encoder::new(&mut header, 40_000, 40_000);
    encoder.set_color(png::ColorType::Grayscale);
    drop(encoder.write_header().unwrap());
    // Signature and header, then the start of the image data.
    header.truncate(33);
    header.extend(b"\0\0\x10\0IDAT\x78\x01");
    let error = decode(&header, true).unwrap_err();
    assert_eq!(error.code, ErrorCode::ImageTooLarge);
    assert!(
        error.message.contains("40,000 x 40,000"),
        "{}",
        error.message
    );
}

fn rendered(image: &Image, colors: usize, alpha: impl Fn(usize) -> u8) -> Rendered {
    let table: Vec<Rgba> = (0..colors)
        .map(|i| [i as u8, 255 - i as u8, (i * 5) as u8, alpha(i)])
        .collect();
    let indices = (0..image.width() * image.height())
        .map(|i| (i * 11 % colors) as u8)
        .collect();
    Rendered::new(image, indices, table)
}

fn enlarge(rendered: &Rendered, n: usize) -> Vec<u8> {
    let rgba = rendered.rgba();
    let rows = rgba.chunks_exact(rendered.width() * 4);
    rows.flat_map(|row| {
        let wide: Vec<u8> = row
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|p| p.repeat(n))
            .collect();
        wide.repeat(n)
    })
    .collect()
}

fn png_type(file: &[u8]) -> (png::ColorType, png::BitDepth) {
    let reader = png::Decoder::new(Cursor::new(file)).read_info().unwrap();
    (reader.info().color_type, reader.info().bit_depth)
}

#[test]
fn png_files_read_back_exactly() {
    use png::BitDepth::{Eight, Four, One, Two};
    use png::ColorType::{Indexed, Rgba};
    let opaque = sample(|_| 255);
    let holes = sample(|i| if i % 3 == 0 { 0 } else { 255 });
    let translucent = sample(|i| (i * 2) as u8);
    let solid = |_| 255;
    let mixed = |i: usize| (i * 100) as u8;
    let cases = [
        (rendered(&opaque, 2, solid), Indexed, One),
        (rendered(&opaque, 3, solid), Indexed, Two),
        (rendered(&opaque, 16, solid), Indexed, Four),
        (rendered(&opaque, 17, solid), Indexed, Eight),
        (rendered(&opaque, 256, solid), Indexed, Eight),
        // Transparent areas take one more entry, if there is room.
        (rendered(&holes, 2, solid), Indexed, Two),
        (rendered(&holes, 255, solid), Indexed, Eight),
        (rendered(&holes, 256, solid), Rgba, Eight),
        // Unless a recolor entry is already transparent.
        (rendered(&holes, 2, mixed), Indexed, One),
        (rendered(&translucent, 4, solid), Rgba, Eight),
        (rendered(&translucent, 4, mixed), Rgba, Eight),
    ];
    for (i, (image, color, depth)) in cases.iter().enumerate() {
        for upscale in [1, 3] {
            for compression in [
                PngCompression::Default,
                PngCompression::None,
                PngCompression::Fast,
                PngCompression::Best,
            ] {
                let file = image.to_png(upscale, compression).unwrap();
                assert_eq!(png_type(&file), (*color, *depth), "case {i}");
                let back = decode(&file, true).unwrap().image;
                assert_eq!(back.width(), image.width() * upscale as usize);
                assert!(
                    back.rgba() == enlarge(image, upscale as usize),
                    "case {i} {compression:?}"
                );
            }
        }
    }
}

#[test]
fn export_size_is_limited() {
    let image = rendered(&sample(|_| 255), 2, |_| 255);
    assert_eq!(
        code(image.to_png(0, PngCompression::Default)),
        ErrorCode::InvalidRecipe
    );
    assert_eq!(
        code(image.to_png(u32::MAX, PngCompression::Default)),
        ErrorCode::ImageTooLarge
    );
    assert_eq!(code(image.to_gif(3000)), ErrorCode::ImageTooLarge);
}

/// GIF pixels are fully opaque or fully transparent.
fn on_off(mut rgba: Vec<u8>) -> Vec<u8> {
    for p in rgba.as_chunks_mut::<4>().0 {
        *p = if p[3] < 128 {
            [0; 4]
        } else {
            [p[0], p[1], p[2], 255]
        };
    }
    rgba
}

fn assert_same_visible(actual: &Image, expected: &[u8], name: &str) {
    assert!(
        on_off(actual.rgba().to_vec()) == on_off(expected.to_vec()),
        "{name}"
    );
}

#[test]
fn gif_files_read_back_exactly() {
    let translucent = sample(|i| (i * 2 + 40) as u8);
    let solid = |_| 255;
    let cases = [
        rendered(&sample(|_| 255), 2, solid),
        rendered(&sample(|_| 255), 256, solid),
        rendered(&translucent, 2, solid),
        rendered(&translucent, 255, solid),
        // Reuses a color that is never visible.
        rendered(&translucent, 256, |i| if i == 9 { 100 } else { 255 }),
    ];
    for (i, image) in cases.iter().enumerate() {
        for upscale in [1, 2] {
            let back = decode(&image.to_gif(upscale).unwrap(), true).unwrap();
            assert_eq!(back.animation_frames(), 1);
            assert_same_visible(
                &back.image,
                &enlarge(image, upscale as usize),
                &format!("case {i}"),
            );
        }
    }
    let full = rendered(&translucent, 256, solid);
    assert_eq!(code(full.to_gif(1)), ErrorCode::GifPaletteFull);
}

#[test]
fn animation_frames_do_not_show_through() {
    let solid = |_| 255;
    let opaque = sample(|_| 255);
    let left = sample(|i| if i % 13 < 6 { 255 } else { 0 });
    let right = sample(|i| if i % 13 < 6 { 0 } else { 255 });
    let frames = [
        rendered(&opaque, 4, solid),
        rendered(&left, 4, solid),
        rendered(&right, 4, solid),
        rendered(&opaque, 200, solid),
        rendered(&right, 7, solid),
    ];
    let mut writer = AnimationWriter::new(&frames[0], 5, 3, 1).unwrap();
    for (delay, frame) in (6..).zip(&frames[1..]) {
        writer.push(frame, delay).unwrap();
    }
    let small = Image::new(1, 1, vec![255; 4]).unwrap();
    let error = writer.push(&rendered(&small, 2, solid), 5).unwrap_err();
    assert_eq!(error.code, ErrorCode::FrameSizeMismatch);
    let file = writer.finish();

    assert_eq!(
        decode(&file, true).unwrap().animation_frames(),
        frames.len()
    );
    let read: Vec<_> = decode_animation(&file)
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(read.len(), frames.len());
    for (i, (read, frame)) in read.iter().zip(&frames).enumerate() {
        assert_eq!(read.delay_cs, 5 + i as u32);
        assert_same_visible(&read.image, &frame.rgba(), &format!("frame {i}"));
    }
}

#[test]
fn frame_delays() {
    assert_eq!(
        [12.0, 30.0, 1000.0, 0.5, 1e-9].map(|f| frame_delay(f).unwrap()),
        [8, 3, 1, 200, 65535]
    );
    for fps in [0.0, -1.0, f64::NAN, f64::INFINITY] {
        assert_eq!(code(frame_delay(fps)), ErrorCode::InvalidRecipe);
    }
}

#[test]
fn taken_apart_images_stay_the_same() {
    let image = Image::new(4, 2, (0..32).map(|i| i as u8 * 8).collect()).unwrap();
    for alpha in [|_| 255, |i: usize| (i * 30) as u8] {
        let whole = rendered(&image, 3, alpha);
        let copy = Rendered::from_parts(
            whole.width(),
            whole.height(),
            whole.indices().to_vec(),
            whole.alpha().map(<[u8]>::to_vec),
            whole.colors().to_vec(),
        );
        assert_eq!(copy, whole);
        assert_eq!(copy.rgba(), whole.rgba());
        assert_eq!(copy.to_gif(2).unwrap(), whole.to_gif(2).unwrap());
    }
}

#[test]
fn delays_are_found_without_decoding() {
    let image = Image::new(4, 2, vec![255; 32]).unwrap();
    let frame = rendered(&image, 2, |_| 255);
    let mut writer = AnimationWriter::new(&frame, 7, 0, 1).unwrap();
    writer.push(&frame, 0).unwrap();
    writer.push(&frame, 250).unwrap();
    let file = writer.finish();
    assert_eq!(decode(&file, true).unwrap().delays_cs, [7, 0, 250]);
    let frames = decode_animation(file).unwrap();
    let delays: Vec<u32> = frames.map(|f| f.unwrap().delay_cs).collect();
    assert_eq!(delays, [7, 0, 250]);
    let png = frame.to_png(1, PngCompression::Default).unwrap();
    assert!(decode(&png, true).unwrap().delays_cs.is_empty());
}
