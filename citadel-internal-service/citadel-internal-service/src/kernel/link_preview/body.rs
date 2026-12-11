//! An upstream body, read no further than a preview needs.

use super::hops::Refused;
use crate::kernel::apps::net::ports::UpstreamBody;

/// A page is read to the end of its `<head>`, or this far. Some large sites write a megabyte
/// of script before their description.
pub(super) const PAGE_BYTES: usize = 1024 * 1024;
/// A picture is read whole or not at all.
pub(super) const PICTURE_BYTES: usize = 5 * 1024 * 1024;

/// The start of a page: up to `PAGE_BYTES`, and no further than its `</head`.
pub(super) async fn page(body: &mut dyn UpstreamBody) -> Result<Vec<u8>, Refused> {
    const END: &[u8] = b"</head";
    let mut read: Vec<u8> = Vec::new();
    while let Some(chunk) = body.next_chunk().await.map_err(|_| Refused)? {
        let seam = read.len().saturating_sub(END.len() - 1);
        read.extend_from_slice(&chunk);
        let ended = read[seam..]
            .windows(END.len())
            .any(|window| window.eq_ignore_ascii_case(END));
        if ended || read.len() >= PAGE_BYTES {
            break;
        }
    }
    read.truncate(PAGE_BYTES);
    Ok(read)
}

/// A whole picture, refused the moment it passes `PICTURE_BYTES`.
pub(super) async fn picture(body: &mut dyn UpstreamBody) -> Result<Vec<u8>, Refused> {
    let mut read: Vec<u8> = Vec::new();
    while let Some(chunk) = body.next_chunk().await.map_err(|_| Refused)? {
        if read.len() + chunk.len() > PICTURE_BYTES {
            return Err(Refused);
        }
        read.extend_from_slice(&chunk);
    }
    Ok(read)
}
