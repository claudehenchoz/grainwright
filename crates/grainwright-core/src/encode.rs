// SPDX-License-Identifier: GPL-3.0-or-later

use std::io::Write;

use serde::{Deserialize, Serialize};

use crate::image::check_size;
use crate::{Error, ErrorCode, Rendered, Rgb, Rgba, composite};

/// How hard to compress a PNG file. It never changes the pixels.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PngCompression {
    /// A balance of speed and size.
    #[default]
    Default,
    /// Not compressed.
    None,
    /// Quick, with larger files.
    Fast,
    /// Slow, with smaller files.
    Best,
}

const WRITES_TO_MEMORY: &str = "writing valid data to memory cannot fail";

impl Rendered {
    /// Writes a PNG file with every pixel repeated `upscale` times in both
    /// directions.
    pub fn to_png(&self, upscale: u32, compression: PngCompression) -> Result<Vec<u8>, Error> {
        let (width, height, upscale) = self.upscaled(upscale)?;
        let mut file = Vec::new();
        let mut encoder = png::Encoder::new(&mut file, width as u32, height as u32);
        encoder.set_compression(match compression {
            PngCompression::Default => png::Compression::Balanced,
            PngCompression::None => png::Compression::NoCompression,
            PngCompression::Fast => png::Compression::Fast,
            PngCompression::Best => png::Compression::High,
        });

        let table = self.png_table();
        let bits = match &table {
            None => 8,
            Some(table) => {
                let (depth, bits) = match table.colors.len() {
                    0..=2 => (png::BitDepth::One, 1),
                    3..=4 => (png::BitDepth::Two, 2),
                    5..=16 => (png::BitDepth::Four, 4),
                    _ => (png::BitDepth::Eight, 8),
                };
                encoder.set_depth(depth);
                encoder.set_color(png::ColorType::Indexed);
                // Filters predict smooth color, which palette indices are not.
                encoder.set_filter(png::Filter::NoFilter);
                encoder.set_palette(
                    table
                        .colors
                        .iter()
                        .flat_map(|c| [c[0], c[1], c[2]])
                        .collect::<Vec<u8>>(),
                );
                if table.colors.iter().any(|c| c[3] < 255) {
                    encoder.set_trns(table.colors.iter().map(|c| c[3]).collect::<Vec<u8>>());
                }
                bits
            }
        };
        if table.is_none() {
            encoder.set_color(png::ColorType::Rgba);
        }

        let mut header = encoder.write_header().expect(WRITES_TO_MEMORY);
        let mut writer = header
            .stream_writer_with_size(1 << 16)
            .expect(WRITES_TO_MEMORY);
        let (sources, indices) = (self.adjusted.rgba(), &self.indices);
        let mut pixels = vec![0; self.width() * 4];
        let mut line = Vec::new();
        for (source, indices) in sources
            .chunks_exact(self.width() * 4)
            .zip(indices.chunks_exact(self.width()))
        {
            line.clear();
            if let Some(table) = &table {
                let row = indices.iter().zip(source.as_chunks::<4>().0);
                let values = row.map(|(&i, s)| if s[3] == 0 { table.transparent } else { i });
                pack(
                    values.flat_map(|v| std::iter::repeat_n(v, upscale)),
                    bits,
                    &mut line,
                );
            } else {
                composite(indices, source, &self.colors, &mut pixels);
                let row = pixels.as_chunks::<4>().0.iter();
                line.extend(row.flat_map(|&p| std::iter::repeat_n(p, upscale)).flatten());
            }
            for _ in 0..upscale {
                writer.write_all(&line).expect(WRITES_TO_MEMORY);
            }
        }
        writer.finish().expect(WRITES_TO_MEMORY);
        header.finish().expect(WRITES_TO_MEMORY);
        Ok(file)
    }

    /// Writes a GIF file with one frame, with every pixel repeated `upscale`
    /// times in both directions.
    pub fn to_gif(&self, upscale: u32) -> Result<Vec<u8>, Error> {
        Ok(AnimationWriter::new(self, 0, 1, upscale)?.finish())
    }

    /// The size after repeating pixels, and the number of repeats.
    fn upscaled(&self, upscale: u32) -> Result<(usize, usize, usize), Error> {
        let upscale = upscale as usize;
        if upscale == 0 {
            return Err(Error::recipe("upscale", "Upscale must be at least 1."));
        }
        let width = self.width().saturating_mul(upscale);
        let height = self.height().saturating_mul(upscale);
        check_size(width, height)?;
        Ok((width, height, upscale))
    }

    /// The color table for an indexed PNG, or `None` if only RGBA can hold the
    /// image.
    fn png_table(&self) -> Option<PngTable> {
        let alphas = || self.adjusted.pixels().iter().map(|p| p[3]);
        if alphas().any(|a| a != 0 && a != 255) {
            return None;
        }
        // Like `composite`, which clears fully transparent pixels.
        let mut colors: Vec<Rgba> = self
            .colors
            .iter()
            .map(|&c| if c[3] == 0 { [0; 4] } else { c })
            .collect();
        let mut transparent = 0;
        if alphas().any(|a| a == 0) {
            let position = colors
                .iter()
                .position(|c| c[3] == 0)
                .unwrap_or(colors.len());
            transparent = u8::try_from(position).ok()?;
            if position == colors.len() {
                colors.push([0; 4]);
            }
        }
        Some(PngTable {
            colors,
            transparent,
        })
    }

    /// Converts to GIF colors, where a pixel is either opaque or transparent.
    fn to_gif_pixels(&self, upscale: usize) -> Result<GifPixels, Error> {
        let mut table: Vec<Rgb> = self.colors.iter().map(|&[r, g, b, _]| [r, g, b]).collect();
        // Any color below half alpha is never drawn, so it can be reused.
        let free = self
            .colors
            .iter()
            .position(|c| c[3] < 128)
            .unwrap_or(table.len());
        let mut transparent = false;
        let mut indices = Vec::with_capacity(self.indices.len() * upscale * upscale);
        let rows = self.adjusted.pixels().chunks_exact(self.width());
        for (row, source) in self.indices.chunks_exact(self.width()).zip(rows) {
            let start = indices.len();
            for (&index, source) in row.iter().zip(source) {
                let alpha = u32::from(source[3]) * u32::from(self.colors[usize::from(index)][3]);
                let mut value = index;
                if (alpha + 127) / 255 < 128 {
                    transparent = true;
                    // Checked below, before the value is used.
                    value = free as u8;
                }
                indices.extend(std::iter::repeat_n(value, upscale));
            }
            let end = indices.len();
            for _ in 1..upscale {
                indices.extend_from_within(start..end);
            }
        }
        if transparent && free == table.len() {
            if free == 256 {
                return Err(Error::new(
                    ErrorCode::GifPaletteFull,
                    "This image has transparent areas, and a GIF needs one of its 256 colors for \
                     them. Use 255 colors or fewer, or export as PNG.",
                ));
            }
            table.push([0; 3]);
        }
        Ok(GifPixels {
            table,
            indices,
            transparent: transparent.then_some(free as u8),
        })
    }
}

struct PngTable {
    colors: Vec<Rgba>,
    transparent: u8,
}

struct GifPixels {
    table: Vec<Rgb>,
    indices: Vec<u8>,
    transparent: Option<u8>,
}

/// Packs values into bytes, starting at the highest bits.
fn pack(values: impl Iterator<Item = u8>, bits: u32, out: &mut Vec<u8>) {
    if bits == 8 {
        out.extend(values);
        return;
    }
    let (mut byte, mut used) = (0, 0);
    for value in values {
        byte = (byte << bits) | value;
        used += bits;
        if used == 8 {
            out.push(byte);
            (byte, used) = (0, 0);
        }
    }
    if used > 0 {
        out.push(byte << (8 - used));
    }
}

/// GIF delay for a frame rate, in hundredths of a second.
pub fn frame_delay(fps: f64) -> Result<u16, Error> {
    if !fps.is_finite() || fps <= 0.0 {
        return Err(Error::recipe(
            "fps",
            "The frame rate must be greater than 0.",
        ));
    }
    // The cast limits very long delays to the largest value GIF can hold.
    Ok((100.0 / fps).round().max(1.0) as u16)
}

/// Writes an animated GIF one frame at a time.
pub struct AnimationWriter {
    encoder: gif::Encoder<Vec<u8>>,
    global: Vec<Rgb>,
    size: (usize, usize),
    upscale: usize,
    first_is_transparent: bool,
    frames: usize,
    /// Held back because how it is cleared depends on the frame after it.
    pending: gif::Frame<'static>,
}

impl AnimationWriter {
    /// Starts an animation. `plays` is how often it runs, or 0 for endless.
    /// `delay_cs` is in hundredths of a second.
    pub fn new(first: &Rendered, delay_cs: u16, plays: u16, upscale: u32) -> Result<Self, Error> {
        let (width, height, upscale) = first.upscaled(upscale)?;
        let pixels = first.to_gif_pixels(upscale)?;
        let (width, height) = (width as u16, height as u16);
        let mut encoder = gif::Encoder::new(Vec::new(), width, height, pixels.table.as_flattened())
            .expect(WRITES_TO_MEMORY);
        // The file stores how often to repeat after the first time.
        let repeat = match plays {
            0 => Some(gif::Repeat::Infinite),
            1 => None,
            n => Some(gif::Repeat::Finite(n - 1)),
        };
        if let Some(repeat) = repeat {
            encoder.set_repeat(repeat).expect(WRITES_TO_MEMORY);
        }
        Ok(Self {
            encoder,
            size: (first.width(), first.height()),
            upscale,
            first_is_transparent: pixels.transparent.is_some(),
            frames: 1,
            pending: gif::Frame {
                width,
                height,
                delay: delay_cs,
                transparent: pixels.transparent,
                buffer: pixels.indices.into(),
                ..gif::Frame::default()
            },
            global: pixels.table,
        })
    }

    /// Adds a frame, which must have the same size as the first.
    pub fn push(&mut self, frame: &Rendered, delay_cs: u16) -> Result<(), Error> {
        let (width, height) = self.size;
        if (frame.width(), frame.height()) != self.size {
            return Err(Error::new(
                ErrorCode::FrameSizeMismatch,
                format!(
                    "Frame {} is {} x {} pixels, but the first frame is {width} x {height}.",
                    self.frames + 1,
                    frame.width(),
                    frame.height()
                ),
            ));
        }
        let pixels = frame.to_gif_pixels(self.upscale)?;
        self.write_pending(pixels.transparent.is_some());
        let shared = self.global.starts_with(&pixels.table);
        self.pending = gif::Frame {
            width: self.pending.width,
            height: self.pending.height,
            delay: delay_cs,
            transparent: pixels.transparent,
            palette: (!shared).then(|| pixels.table.into_flattened()),
            buffer: pixels.indices.into(),
            ..gif::Frame::default()
        };
        self.frames += 1;
        Ok(())
    }

    /// Completes the file.
    pub fn finish(mut self) -> Vec<u8> {
        // The first frame follows the last one when the animation repeats.
        self.write_pending(self.frames > 1 && self.first_is_transparent);
        self.encoder.into_inner().expect(WRITES_TO_MEMORY)
    }

    fn write_pending(&mut self, next_is_transparent: bool) {
        // Without clearing, this frame would show through the next one.
        self.pending.dispose = if next_is_transparent {
            gif::DisposalMethod::Background
        } else {
            gif::DisposalMethod::Keep
        };
        self.encoder
            .write_frame(&self.pending)
            .expect(WRITES_TO_MEMORY);
    }
}
