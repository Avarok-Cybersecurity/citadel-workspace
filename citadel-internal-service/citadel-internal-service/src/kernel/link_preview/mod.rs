//! Link previews (`FetchLinkPreview`): a page's title and picture, read by the SENDER's agent
//! and sent inside the encrypted message, so that no recipient ever contacts the site.
//!
//! The page and everything on it are hostile input. Nothing here listens; a request goes out
//! only to an https address the shared SSRF policy (`citadel_app_net_policy::decide`) allows
//! with private networks off: private, loopback, link-local, CGNAT, multicast and metadata
//! addresses are refused in IPv4 and IPv6, whatever name led to them. Every hop -- each
//! redirect, and the picture -- is decided, resolved, decided again over every address, and
//! connected to those addresses only, so a second DNS answer cannot move it (hops.rs). No
//! cookie, credential or referrer is sent. Bytes and time are capped (body.rs), the page is
//! read by a scanner that runs nothing (head.rs), and the picture is decoded under limits and
//! encoded afresh, which leaves its metadata behind (picture.rs).
//!
//! Nothing about a preview is logged: what a member links to is part of a private message.

#[cfg(not(target_arch = "wasm32"))]
mod body;
#[cfg(not(target_arch = "wasm32"))]
mod entities;
#[cfg(not(target_arch = "wasm32"))]
mod fetch;
#[cfg(not(target_arch = "wasm32"))]
mod head;
#[cfg(not(target_arch = "wasm32"))]
mod hops;
#[cfg(not(target_arch = "wasm32"))]
mod picture;
#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests;
#[cfg(not(target_arch = "wasm32"))]
mod text;

#[cfg(not(target_arch = "wasm32"))]
pub(crate) use fetch::LinkPreviews;

use async_trait::async_trait;
use citadel_internal_service_types::{LinkPreview, LinkPreviewRefusal};

/// Makes previews. The kernel holds none until the agent binary configures outbound requests
/// (`with_app_net`), and an agent in a page never does: a page cannot read other sites.
#[async_trait]
pub(crate) trait PreviewLinks: Send + Sync {
    async fn preview(&self, cid: u64, url: &str) -> Result<LinkPreview, LinkPreviewRefusal>;
}
