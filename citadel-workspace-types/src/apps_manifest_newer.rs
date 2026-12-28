//! A manifest that does not read because it asks for a capability this workspace does not have yet.
//! It is said apart from a malformed one: what helps is a newer workspace, not a repaired app.

use crate::apps::Capability;
use serde::Deserialize;

const MAX_NAME_CHARS: usize = 64;

#[derive(Deserialize)]
struct Asks {
    capabilities: Vec<Ask>,
}

#[derive(Deserialize)]
struct Ask {
    cap: String,
}

/// A capability's name in any release: lower-case words joined by dots.
fn is_name(cap: &str) -> bool {
    cap.len() <= MAX_NAME_CHARS
        && cap.split('.').all(|word| {
            !word.is_empty() && word.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
        })
}

/// The first capability `manifest` asks for that is named as one but is not one of ours.
pub(crate) fn newer_capability(manifest: &[u8]) -> Option<String> {
    let asks: Asks = serde_json::from_slice(manifest).ok()?;
    asks.capabilities
        .into_iter()
        .map(|ask| ask.cap)
        .find(|cap| {
            is_name(cap) && serde_json::from_value::<Capability>(cap.as_str().into()).is_err()
        })
}
