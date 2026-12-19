//! `PeerSignal::P2pResume`'s body (reattach v3, P2P.md §6.3): a link parked across a C2S session's
//! replacement resumes through the server, which routes each step but cannot read, alter or move
//! it. Each step is a v3 frame (`link::reattach::v3::frame`) sealed under the pair's P2P ratchet,
//! carried as opaque bytes.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum P2pResumeStep {
    /// The resuming end's signed proof (`encode_resume`), posted to the peer.
    Present(Vec<u8>),
    /// The peer's answer (`encode_answer`): sealed `Resumed`, or a refusal. Only an answer the
    /// server routes back to the posting it answers forges the pair's relay routes.
    Answer(Vec<u8>),
    /// The resuming end's sealed confirmation, over the routes the answer forged: the resume
    /// commits on it.
    Confirm(Vec<u8>),
}
