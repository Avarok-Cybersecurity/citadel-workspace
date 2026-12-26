//! Adding a peer's ICE candidates one at a time. A browser may refuse one it cannot use while the
//! rest are good (WebKitGTK refused a port it called invalid), and ICE needs only one pair, so a
//! refused candidate is skipped rather than the whole description. Target-agnostic so it is
//! tested natively; `wasm_rtc.rs` hands it the browser's `addIceCandidate`.

use std::future::Future;

use crate::proto::peer::peer_crypt::IceCandidateData;

const PROTOCOLS: [&str; 2] = ["udp", "tcp"];
const TYPES: [&str; 4] = ["host", "srflx", "prflx", "relay"];

/// What a candidate is, never where: its transport and its type, each from a fixed list (`other`
/// for anything else), so an unreadable line cannot carry an address into a log.
pub(crate) fn candidate_kind(candidate: &str) -> String {
    let fields: Vec<&str> = candidate.split_whitespace().collect();
    let protocol = fields.get(2).map(|p| p.to_ascii_lowercase());
    let protocol = PROTOCOLS
        .into_iter()
        .find(|known| protocol.as_deref() == Some(*known));
    let kind = fields
        .iter()
        .position(|f| *f == "typ")
        .and_then(|at| fields.get(at + 1));
    let kind = TYPES.into_iter().find(|known| kind == Some(known));
    format!(
        "{} {}",
        protocol.unwrap_or("other"),
        kind.unwrap_or("other")
    )
}

/// Adds each of `candidates` with `add`, which fails with the error's name. Returns what was
/// refused, by kind and error name only.
pub(crate) async fn add_each<F, Fut>(candidates: &[IceCandidateData], mut add: F) -> Vec<String>
where
    F: FnMut(&IceCandidateData) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let mut refused = Vec::new();
    for candidate in candidates {
        if let Err(name) = add(candidate).await {
            refused.push(format!("{} ({name})", candidate_kind(&candidate.candidate)));
        }
    }
    refused
}
