//! A Migrate's raw link frames on the new path (WIRE.md §4, SWAP.md §2): `CUTOVER { sent }`,
//! `REWIND { after }` and `REWIND_MARK { after }`.
//!
//! The frame is raw, [`MAGIC_SWAP`] and a seal, so the merge below the session can read it; the
//! count it carries is sealed under the session's keys over its direction and the resume it
//! belongs to (attempt and `path_nonce`). A count acts on the merge only once it opened for this
//! resume and this direction: a forged or altered one would drop, reorder or stall frames.

use super::answer::{opened, sealed};
use bytes::Bytes;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;

pub(crate) const MAGIC_SWAP: &[u8; 16] = b"citadel-swap-v01";
const SWAP_DOMAIN: &[u8] = b"citadel/resume/v3/swap";

/// What a swap frame says.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum SwapFrame {
    /// The sender stopped its old path after its `sent`-th frame.
    Cutover { sent: u64 },
    /// Send again everything after `after`, behind a mark.
    Rewind { after: u64 },
    /// What follows starts after `after`.
    Mark { after: u64 },
}

/// The resume and the direction a swap frame belongs to.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct SwapBinding {
    pub(crate) attempt: u64,
    pub(crate) path_nonce: [u8; 32],
    /// Whether the client sends it.
    pub(crate) from_client: bool,
}

/// What a frame body read off the new path is.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Read {
    /// Not a swap frame: a frame of the session.
    Other,
    /// A swap frame that did not open for this resume and direction: never acted on.
    Refused,
    Swap(SwapFrame),
}

impl SwapFrame {
    fn parts(self) -> (u8, u64) {
        match self {
            Self::Cutover { sent } => (0, sent),
            Self::Rewind { after } => (1, after),
            Self::Mark { after } => (2, after),
        }
    }

    fn from_parts(kind: u8, count: u64) -> Option<Self> {
        match kind {
            0 => Some(Self::Cutover { sent: count }),
            1 => Some(Self::Rewind { after: count }),
            2 => Some(Self::Mark { after: count }),
            _ => None,
        }
    }
}

fn body(binding: &SwapBinding, kind: u8, count: u64) -> Vec<u8> {
    let mut body = vec![kind, u8::from(binding.from_client)];
    body.extend_from_slice(&binding.attempt.to_be_bytes());
    body.extend_from_slice(&binding.path_nonce);
    body.extend_from_slice(&count.to_be_bytes());
    body
}

/// `frame` as a raw frame's body, sealed under `ratchet` for `binding`.
pub(crate) fn seal_swap<R: Ratchet>(
    ratchet: &R,
    binding: &SwapBinding,
    frame: SwapFrame,
) -> Result<Bytes, NetworkError> {
    let (kind, count) = frame.parts();
    let mut raw = MAGIC_SWAP.to_vec();
    raw.extend_from_slice(&sealed(ratchet, SWAP_DOMAIN, &body(binding, kind, count))?);
    Ok(Bytes::from(raw))
}

/// Reads a raw frame's body: a swap frame only when it opens under `ratchet` for `binding`.
pub(crate) fn read_swap<R: Ratchet>(ratchet: &R, binding: &SwapBinding, raw: &[u8]) -> Read {
    let Some(seal) = raw.strip_prefix(MAGIC_SWAP.as_slice()) else {
        return Read::Other;
    };
    let Some(plain) = opened(ratchet, SWAP_DOMAIN, seal) else {
        return Read::Refused;
    };
    let Some((&[kind, _], rest)) = plain.split_first_chunk::<2>() else {
        return Read::Refused;
    };
    let Some(count) = rest
        .last_chunk::<8>()
        .map(|count| u64::from_be_bytes(*count))
    else {
        return Read::Refused;
    };
    match SwapFrame::from_parts(kind, count) {
        Some(frame) if plain == body(binding, kind, count) => Read::Swap(frame),
        _ => Read::Refused,
    }
}

#[cfg(test)]
#[path = "swap_frame_tests.rs"]
mod tests;
