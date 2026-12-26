//! A signed key-exchange stage covers the protocol version its sender announces.
//!
//! `PeerSignal::Kex` carries `sender_protocol_version` beside the stage, where the server relaying
//! it could rewrite it, and every gate a pair runs reads it (the transports it agrees, its link
//! mode, the QUIC certificate binding). From `SIGNED_KEX_VERSION_SINCE` on, each side appends its
//! version to the KEM transfer it writes in its signed stage (Stage0, Stage1), behind a marker:
//!
//! ```text
//! transfer = bincode(kem_transfer) ‖ KEX_VERSION_MARKER ‖ u32be(protocol_version)
//! ```
//!
//! The stage's transcript digest covers the transfer as written (`kex_auth`), so its signature
//! covers the version. A node from before decodes the KEM transfer, ignores what follows it, and
//! verifies the same digest. The receiver takes the peer's version only from what was signed:
//!
//! - a stage naming a version: the announced version must be that one;
//! - a signed stage naming none: a peer from before, which cannot announce a version at or after
//!   `SIGNED_KEX_VERSION_SINCE` (such a peer would have signed it);
//! - an unsigned stage (an account with no identity key) naming none: nothing is authenticated,
//!   and the announced version is taken as before.
//!
//! A refusal ends the exchange as a stage whose signature fails does. Stage2 is not signed: the
//! responder keeps the version it authenticated from Stage0.

use crate::constants::{protocol_version_at_least, PROTOCOL_VERSION, SIGNED_KEX_VERSION_SINCE};
use crate::proto::peer::kex_auth::PeerKexIdentity;
use embedded_semver::prelude::*;

/// Precedes the version in a transfer; a KEM transfer from before ends this way with negligible
/// probability.
const KEX_VERSION_MARKER: [u8; 16] = *b"citadel/kex-ver\x01";
const TRAILER_LEN: usize = KEX_VERSION_MARKER.len() + 4;

/// `transfer` with this node's protocol version appended, for the stage this node signs.
pub(crate) fn with_signed_version(transfer: Vec<u8>) -> Vec<u8> {
    append(transfer, *PROTOCOL_VERSION)
}

pub(super) fn append(mut transfer: Vec<u8>, version: u32) -> Vec<u8> {
    transfer.extend_from_slice(&KEX_VERSION_MARKER);
    transfer.extend_from_slice(&version.to_be_bytes());
    transfer
}

/// The KEM transfer and the version a stage's transfer names, if it names one.
pub(crate) fn split(transfer: &[u8]) -> (&[u8], Option<u32>) {
    let Some(at) = transfer.len().checked_sub(TRAILER_LEN) else {
        return (transfer, None);
    };
    let (kem, trailer) = transfer.split_at(at);
    let (marker, version) = trailer.split_at(KEX_VERSION_MARKER.len());
    match (marker == KEX_VERSION_MARKER, <[u8; 4]>::try_from(version)) {
        (true, Ok(version)) => (kem, Some(u32::from_be_bytes(version))),
        _ => (transfer, None),
    }
}

/// The peer's protocol version, from the stage's `transfer` and the `announced` version relayed
/// beside it, given what the stage's signature proved (`identity`).
pub(crate) fn authenticated(
    announced: u32,
    transfer: &[u8],
    identity: &PeerKexIdentity,
) -> Result<u32, String> {
    match (split(transfer).1, identity) {
        (Some(named), _) if named == announced => Ok(named),
        (Some(named), _) => Err(format!(
            "the peer's key exchange names protocol version {}, but was relayed as {}",
            shown(named),
            shown(announced)
        )),
        (None, PeerKexIdentity::Signed { .. })
            if protocol_version_at_least(Some(announced), SIGNED_KEX_VERSION_SINCE) =>
        {
            Err(format!(
                "the peer's key exchange was relayed as protocol version {}, but its signed stage \
                 names no version",
                shown(announced)
            ))
        }
        (None, _) => Ok(announced),
    }
}

fn shown(version: u32) -> String {
    match Semver::from_u32(version) {
        Ok(v) => format!("{}.{}.{}", v.major, v.minor, v.patch),
        Err(_) => format!("{version:#x}"),
    }
}

#[cfg(test)]
#[path = "kex_version_tests.rs"]
mod tests;
