//! A site's picture, decoded under limits and encoded afresh: small, upright, and with none
//! of the original's metadata.

use super::hops::Refused;
use base64::Engine as _;
use citadel_internal_service_types::{LinkPreview, LinkPreviewImage};
use image::codecs::jpeg::JpegEncoder;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, RgbImage};
use std::io::Cursor;

/// The only formats decoded, whatever the site called them.
const FORMATS: [ImageFormat; 4] = [
    ImageFormat::Jpeg,
    ImageFormat::Png,
    ImageFormat::WebP,
    ImageFormat::Gif,
];
/// A picture that claims more than this is refused from its header, before any pixel.
const MAX_SOURCE_SIDE: u32 = 8192;
const MAX_DECODE_BYTES: u64 = 96 * 1024 * 1024;
/// Smaller is a tracking pixel or a favicon, not a picture of the page.
const MIN_SIDE: u32 = 32;
/// Tried in turn until the result fits `LinkPreview::MAX_IMAGE_BYTES`: longer side, quality.
const ENCODINGS: [(u32, u8); 4] = [
    (LinkPreview::MAX_IMAGE_SIDE, 78),
    (LinkPreview::MAX_IMAGE_SIDE, 60),
    (400, 55),
    (280, 45),
];

pub(super) fn small(bytes: &[u8]) -> Result<LinkPreviewImage, Refused> {
    let picture = decoded(bytes)?;
    if picture.width() < MIN_SIDE || picture.height() < MIN_SIDE {
        return Err(Refused);
    }
    for (side, quality) in ENCODINGS {
        let fitted = if picture.width().max(picture.height()) > side {
            picture.thumbnail(side, side)
        } else {
            picture.clone()
        };
        let flat = on_white(&fitted);
        let mut jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut jpeg, quality)
            .encode_image(&flat)
            .map_err(|_| Refused)?;
        if jpeg.len() <= LinkPreview::MAX_IMAGE_BYTES {
            return Ok(LinkPreviewImage {
                jpeg_base64: base64::engine::general_purpose::STANDARD.encode(&jpeg),
                width: flat.width(),
                height: flat.height(),
            });
        }
    }
    Err(Refused)
}

fn decoded(bytes: &[u8]) -> Result<DynamicImage, Refused> {
    let format = image::guess_format(bytes).map_err(|_| Refused)?;
    if !FORMATS.contains(&format) {
        return Err(Refused);
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SOURCE_SIDE);
    limits.max_image_height = Some(MAX_SOURCE_SIDE);
    limits.max_alloc = Some(MAX_DECODE_BYTES);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|_| Refused)?;
    if decoder.total_bytes() > MAX_DECODE_BYTES {
        return Err(Refused);
    }
    // Which way up is metadata too, so it is applied before the metadata is left behind.
    let orientation = decoder.orientation().map_err(|_| Refused)?;
    let mut picture = DynamicImage::from_decoder(decoder).map_err(|_| Refused)?;
    picture.apply_orientation(orientation);
    Ok(picture)
}

/// JPEG has no transparency: a see-through logo is drawn on white, as a page would.
fn on_white(picture: &DynamicImage) -> RgbImage {
    let rgba = picture.to_rgba8();
    RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let [r, g, b, a] = rgba.get_pixel(x, y).0;
        let over = |c: u8| {
            let (c, a) = (u16::from(c), u16::from(a));
            u8::try_from((c * a + 255 * (255 - a)) / 255).unwrap_or(u8::MAX)
        };
        image::Rgb([over(r), over(g), over(b)])
    })
}
