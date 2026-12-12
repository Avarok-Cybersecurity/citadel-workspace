//! A link preview: what the sender's agent read off a linked page, carried inside the
//! encrypted message so that no recipient contacts the site.
//!
//! Everything in one is the sender's claim. The receiving agent drops one outside the limits
//! here, and the window shows the link's own domain beside it.

use crate::plaintext_debug_fmt;
use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// A picture, re-encoded by the agent that fetched it: no metadata survives.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LinkPreviewImage {
    /// A baseline JPEG, in base64: stored history and the agent socket are JSON.
    #[debug(with = plaintext_debug_fmt)]
    pub jpeg_base64: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LinkPreview {
    /// The link as it was asked for: which of the message's links the card is of.
    #[debug(with = plaintext_debug_fmt)]
    pub url: String,
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional))]
    #[debug(with = crate::secret_debug_fmt)]
    pub title: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional))]
    #[debug(with = crate::secret_debug_fmt)]
    pub site_name: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional))]
    pub image: Option<LinkPreviewImage>,
}

impl LinkPreview {
    pub const MAX_URL_BYTES: usize = 2048;
    /// Characters kept of a title and of a site name.
    pub const MAX_TITLE_CHARS: usize = 200;
    pub const MAX_SITE_NAME_CHARS: usize = 80;
    /// The re-encoded picture. A stored page holds fifty messages and is rewritten whole on
    /// every change to one of them, so a card has to stay small.
    pub const MAX_IMAGE_BYTES: usize = 24 * 1024;
    /// The longer side of the re-encoded picture.
    pub const MAX_IMAGE_SIDE: u32 = 560;

    /// Whether an agent would have made this one: what keeps a peer from sending a card that
    /// is megabytes long.
    pub fn is_within_limits(&self) -> bool {
        let fits = |text: &Option<String>, most: usize| {
            text.as_ref().is_none_or(|t| t.chars().count() <= most)
        };
        self.url.len() <= Self::MAX_URL_BYTES
            && self.url.starts_with("https://")
            && fits(&self.title, Self::MAX_TITLE_CHARS)
            && fits(&self.site_name, Self::MAX_SITE_NAME_CHARS)
            && self.image.as_ref().is_none_or(|image| {
                let side = 1..=Self::MAX_IMAGE_SIDE;
                image.jpeg_base64.len() <= Self::MAX_IMAGE_BYTES.div_ceil(3) * 4
                    && side.contains(&image.width)
                    && side.contains(&image.height)
            })
    }
}

/// Why there is no preview. Closed, and one answer for every reason to do with the site or
/// the address: a page cannot map a network by which refusal it got.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum LinkPreviewRefusal {
    /// This agent was started without outbound requests configured, or runs in a page.
    NotConfigured,
    /// The session is not this connection's, or is not signed in.
    Session,
    /// Too many previews in the last minute, or too many at once.
    Busy,
    /// Refused, unreachable, too slow, or nothing on the page to show.
    NoPreview,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LinkPreviewResponse {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub preview: LinkPreview,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LinkPreviewFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub refusal: LinkPreviewRefusal,
}

#[cfg(test)]
#[path = "link_preview_tests.rs"]
mod tests;
