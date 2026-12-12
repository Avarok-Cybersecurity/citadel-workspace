//! A message's link card on the wire: `payload.link_preview`.
//!
//! A peer from before cards reads the keys it knows and skips this one, so it shows the
//! message without its card. One outside the limits is skipped here the same way.

use super::{opt_text, string};
use crate::kernel::conversations::cbor::Value;
use citadel_internal_service_types::{LinkPreview, LinkPreviewImage};

pub(super) const KEY: &str = "link_preview";

pub(super) fn write(preview: &LinkPreview) -> Value {
    let image = preview.image.as_ref().map_or(Value::Undefined, |image| {
        Value::object(vec![
            ("jpeg_base64", Value::text(image.jpeg_base64.clone())),
            ("width", Value::number(f64::from(image.width))),
            ("height", Value::number(f64::from(image.height))),
        ])
    });
    Value::object(vec![
        ("url", Value::text(preview.url.clone())),
        ("title", opt_text(&preview.title)),
        ("site_name", opt_text(&preview.site_name)),
        ("image", image),
    ])
}

pub(super) fn read(value: &Value) -> Option<LinkPreview> {
    let preview = LinkPreview {
        url: string(value.get("url"))?,
        title: string(value.get("title")),
        site_name: string(value.get("site_name")),
        image: value.get("image").and_then(image),
    };
    preview.is_within_limits().then_some(preview)
}

fn image(value: &Value) -> Option<LinkPreviewImage> {
    let side = |key: &str| {
        let number = value.get(key)?.as_number()?;
        (number.fract() == 0.0 && (1.0..=f64::from(u32::MAX)).contains(&number))
            .then_some(number as u32)
    };
    Some(LinkPreviewImage {
        jpeg_base64: string(value.get("jpeg_base64"))?,
        width: side("width")?,
        height: side("height")?,
    })
}

#[cfg(test)]
#[path = "command_card_tests.rs"]
mod tests;
