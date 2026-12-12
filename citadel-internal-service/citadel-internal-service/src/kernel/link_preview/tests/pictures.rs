//! The picture on a card: where it is asked for, and what is left of it.

use super::super::picture::small;
use super::*;
use base64::Engine as _;
use image::{DynamicImage, ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};
use std::io::Cursor;

fn encoded(picture: &DynamicImage, format: ImageFormat) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    picture.write_to(&mut out, format).expect("encodes");
    out.into_inner()
}

/// Noise, which compresses worst.
fn noise(width: u32, height: u32) -> DynamicImage {
    DynamicImage::ImageRgb8(RgbImage::from_fn(width, height, |x, y| {
        let n = x.wrapping_mul(2_654_435_761) ^ y.wrapping_mul(40_503).rotate_left(7);
        Rgb([n as u8, (n >> 8) as u8, (n >> 16) as u8])
    }))
}

fn jpeg(preview: &LinkPreview) -> Vec<u8> {
    let image = preview.image.as_ref().expect("a picture");
    base64::engine::general_purpose::STANDARD
        .decode(&image.jpeg_base64)
        .expect("base64")
}

fn page(image: &str) -> Reply {
    html(&format!(
        r#"<title>t</title><meta property="og:image" content="{image}">"#
    ))
}

async fn with_picture(image: &str, picture: Reply) -> (World, LinkPreview) {
    let w = world()
        .site("example.com")
        .site("cdn.example.net")
        .replies(page(image))
        .replies(picture);
    let preview = w.preview("https://example.com/news/today?x=1").await;
    (w, preview.expect("a preview"))
}

#[tokio::test]
async fn the_picture_is_asked_for_where_the_page_says_it_is() {
    let png = encoded(&noise(64, 64), ImageFormat::Png);
    for (written, asked) in [
        (
            "https://cdn.example.net/a.png",
            "https://cdn.example.net:443/a.png",
        ),
        (
            "//cdn.example.net/a.png",
            "https://cdn.example.net:443/a.png",
        ),
        (
            "http://cdn.example.net/a.png",
            "https://cdn.example.net:443/a.png",
        ),
        ("/a.png#top", "https://example.com:443/a.png"),
        (
            "a b.png?w=1&amp;h=2",
            "https://example.com:443/news/a%20b.png?w=1&h=2",
        ),
    ] {
        let (w, preview) = with_picture(written, reply("image/png", &png)).await;
        assert_eq!(w.asked()[1], asked, "{written}");
        assert!(preview.image.is_some(), "{written}");
        assert!(preview.is_within_limits());
    }
}

#[tokio::test]
async fn a_picture_that_cannot_be_had_leaves_the_card_without_one() {
    let png = encoded(&noise(64, 64), ImageFormat::Png);
    // A whole picture and then padding, which a decoder ignores: only the cap refuses it.
    let huge = Reply {
        chunks: std::iter::once(png.clone())
            .chain((0..90).map(|_| vec![0u8; 64 * 1024]))
            .collect(),
        ..reply("image/png", b"")
    };
    for (what, answer) in [
        ("svg", reply("image/svg+xml", b"<svg onload='x'/>")),
        ("svg called png", reply("image/png", b"<svg onload='x'/>")),
        ("html", reply("text/html", b"<title>x</title>")),
        ("cut short", reply("image/png", &png[..png.len() / 2])),
        ("past the byte cap", huge),
    ] {
        let (_, preview) = with_picture("https://cdn.example.net/a", answer).await;
        assert_eq!(preview.image, None, "{what}");
        assert_eq!(preview.title.as_deref(), Some("t"), "{what}");
    }
}

#[tokio::test]
async fn a_picture_on_a_private_address_is_not_asked_for() {
    let w = world()
        .site("example.com")
        .replies(page("https://nas.example/camera.jpg"));
    w.resolver.answer("nas.example", &["192.168.1.20"]);
    let preview = w.preview("https://example.com/").await.expect("a preview");
    assert_eq!((preview.image, w.asked().len()), (None, 1));
}

#[tokio::test]
async fn a_link_to_a_picture_is_a_card_of_that_picture() {
    let png = encoded(&noise(64, 48), ImageFormat::Png);
    let w = world()
        .site("example.com")
        .replies(reply("image/png", &png));
    let preview = w
        .preview("https://example.com/a.png")
        .await
        .expect("a preview");
    let image = preview.image.expect("a picture");
    assert_eq!((image.width, image.height, preview.title), (64, 48, None));
}

#[tokio::test]
async fn the_worst_picture_still_fits_the_card() {
    let png = encoded(&noise(2400, 1260), ImageFormat::Png);
    // Over the byte cap as PNG, so asked of the encoder directly.
    let image = small(&png).expect("a picture");
    assert!(image.jpeg_base64.len() <= LinkPreview::MAX_IMAGE_BYTES.div_ceil(3) * 4);
    let ratio = f64::from(image.width) / f64::from(image.height);
    assert!((ratio - 2400.0 / 1260.0).abs() < 0.05, "{ratio}");
}

/// An EXIF block holding a place and a camera, and an orientation of 6 (a quarter turn).
fn with_exif(jpeg: &[u8]) -> Vec<u8> {
    let mut tiff = b"MM\0\x2a\0\0\0\x08\0\x02".to_vec();
    tiff.extend(b"\x01\x12\0\x03\0\0\0\x01\0\x06\0\0"); // Orientation = 6
    tiff.extend(b"\x01\x10\0\x02\0\0\0\x0c\0\0\0\x26"); // Model, at 0x26
    tiff.extend(b"\0\0\0\0PocketCam 1\0");
    let mut exif = b"Exif\0\0".to_vec();
    exif.extend(tiff);
    let length = u16::try_from(exif.len() + 2).expect("short");
    let mut out = jpeg[..2].to_vec();
    out.extend([0xff, 0xe1]);
    out.extend(length.to_be_bytes());
    out.extend(exif);
    out.extend(&jpeg[2..]);
    out
}

#[tokio::test]
async fn the_picture_keeps_none_of_its_metadata_and_stays_the_right_way_up() {
    let photo = with_exif(&encoded(&noise(120, 60), ImageFormat::Jpeg));
    let (_, preview) =
        with_picture("https://cdn.example.net/p.jpg", reply("image/jpeg", &photo)).await;
    let image = preview.image.clone().expect("a picture");
    assert_eq!((image.width, image.height), (60, 120));
    let made = jpeg(&preview);
    let holds = |needle: &[u8]| made.windows(needle.len()).any(|w| w == needle);
    assert!(photo.windows(9).any(|w| w == b"PocketCam"));
    assert!(!holds(b"PocketCam") && !holds(b"Exif"));
}

#[test]
fn a_see_through_picture_is_drawn_on_white() {
    let clear = DynamicImage::ImageRgba8(RgbaImage::from_pixel(64, 64, Rgba([0, 0, 0, 0])));
    let image = small(&encoded(&clear, ImageFormat::Png)).expect("a picture");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(image.jpeg_base64)
        .expect("base64");
    let shown = image::load_from_memory(&bytes).expect("decodes").to_rgb8();
    assert!(shown.pixels().all(|p| p.0.iter().all(|c| *c > 250)));
}

/// A few bytes that claim sixty thousand pixels a side are refused from the header.
#[test]
fn a_picture_that_would_fill_the_memory_is_refused_before_it_is_decoded() {
    let mut png = encoded(&noise(64, 64), ImageFormat::Png);
    png[16..20].copy_from_slice(&60_000u32.to_be_bytes());
    png[20..24].copy_from_slice(&60_000u32.to_be_bytes());
    assert!(small(&png).is_err());
    let pixel = encoded(&noise(1, 1), ImageFormat::Gif);
    assert!(small(&pixel).is_err(), "a tracking pixel is not a picture");
}
