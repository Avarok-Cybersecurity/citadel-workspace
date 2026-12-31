//! Which adjacent nodes this node takes part with, decided from their protocol version.
//!
//! A node takes part only with a node in its own `major.minor` release at
//! [`OLDEST_PEER_PROTOCOL_VERSION`] or later. Anything else is refused by name
//! ([`ErrorCode::ProtocolVersionUnsupported`]) before any work is done for it: there are no
//! translations for an older node. Each `*_SINCE` gate in [`crate::constants`] at or below the
//! oldest admitted version therefore always holds for a node that got this far.

use citadel_io::{error, ErrorCode, NetworkError};
use embedded_semver::prelude::*;

/// The oldest protocol version a node takes part with: 0.12.18 (`PQ_TRANSPORT_SINCE`), written
/// out rather than derived from this node's own version. A node before it runs ring, whose only
/// key exchanges are classical, and every TLS connection is now post-quantum only, so nothing
/// could reach it anyway; the gate refuses it by name where the version is known before TLS.
/// Tracking the current version instead would refuse every deployed agent the day a later patch
/// ships.
pub const OLDEST_PEER_PROTOCOL_VERSION: (u8, u8, u8) = (0, 12, 18);

/// `Ok` when this node takes part with a node announcing `version`; otherwise the named refusal.
pub fn check_peer_protocol_version(version: u32) -> Result<(), NetworkError> {
    let theirs =
        Semver::from_u32(version).map_err(|_| error!(ErrorCode::PreconnectSemverParseFailed))?;
    let theirs = (theirs.major, theirs.minor, theirs.patch);
    let oldest = (
        OLDEST_PEER_PROTOCOL_VERSION.0 as usize,
        OLDEST_PEER_PROTOCOL_VERSION.1 as usize,
        OLDEST_PEER_PROTOCOL_VERSION.2 as usize,
    );
    let same_release = theirs.0 == oldest.0 && theirs.1 == oldest.1;
    if same_release && theirs >= oldest {
        return Ok(());
    }
    Err(error!(
        ErrorCode::ProtocolVersionUnsupported,
        format!("{}.{}.{}", theirs.0, theirs.1, theirs.2),
        format!("{}.{}.{}", oldest.0, oldest.1, oldest.2)
    ))
}

/// This node's own protocol version: major, minor, patch.
pub const PROTOCOL_VERSION_PARTS: (u8, u8, u8) = (
    crate::constants::MAJOR_VERSION,
    crate::constants::MINOR_VERSION,
    crate::constants::PATCH_VERSION,
);

/// Which of the two nodes has to be updated after a refusal for the protocol version.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OlderNode {
    /// The node this runs on.
    This,
    /// The node it connected to.
    Other,
}

/// The older of the two nodes, from the two versions a [`ErrorCode::ProtocolVersionUnsupported`]
/// carries (the one refused, and the oldest the refusing node admits), whichever of the two
/// refused the other. `None` for any other error.
pub fn older_node(refusal: &NetworkError) -> Option<OlderNode> {
    older_than(PROTOCOL_VERSION_PARTS, refusal)
}

fn older_than(own: (u8, u8, u8), refusal: &NetworkError) -> Option<OlderNode> {
    if refusal.code() != ErrorCode::ProtocolVersionUnsupported {
        return None;
    }
    let refused = version_argument(refusal, 0)?;
    let the_refused_is_older = refused < version_argument(refusal, 1)?;
    // No node refuses its own version: where that is the one refused, the other node refused.
    let this_was_refused = refused == own;
    Some(if the_refused_is_older == this_was_refused {
        OlderNode::This
    } else {
        OlderNode::Other
    })
}

fn version_argument(refusal: &NetworkError, index: usize) -> Option<(u8, u8, u8)> {
    let version = refusal.argument(index)?;
    let mut parts = version.split('.').map(|part| part.parse::<u8>().ok());
    let parsed = (parts.next()??, parts.next()??, parts.next()??);
    parts.next().is_none().then_some(parsed)
}

#[cfg(test)]
#[path = "version_gate_older_tests.rs"]
mod older_tests;

#[cfg(test)]
mod tests {
    use super::*;

    fn version(major: usize, minor: usize, patch: usize) -> u32 {
        Semver::new(major, minor, patch).to_u32().unwrap()
    }

    fn oldest() -> (usize, usize, usize) {
        (
            OLDEST_PEER_PROTOCOL_VERSION.0 as usize,
            OLDEST_PEER_PROTOCOL_VERSION.1 as usize,
            OLDEST_PEER_PROTOCOL_VERSION.2 as usize,
        )
    }

    fn refused(version: u32) -> bool {
        matches!(
            check_peer_protocol_version(version).map_err(|err| err.code()),
            Err(ErrorCode::ProtocolVersionUnsupported)
        )
    }

    #[test]
    fn this_node_and_a_later_patch_are_admitted() {
        let (major, minor, patch) = oldest();
        check_peer_protocol_version(*crate::constants::PROTOCOL_VERSION).unwrap();
        check_peer_protocol_version(version(major, minor, patch)).unwrap();
        check_peer_protocol_version(version(major, minor, patch + 1)).unwrap();
    }

    #[test]
    fn an_older_patch_is_refused_by_name() {
        let (major, minor, patch) = oldest();
        assert!(
            patch > 0,
            "the oldest admitted patch must leave an older one to refuse"
        );
        assert!(refused(version(major, minor, patch - 1)));
        assert!(refused(version(major, minor, 0)));
        let message = check_peer_protocol_version(version(major, minor, patch - 1))
            .unwrap_err()
            .into_string();
        assert!(
            message.contains(&format!("{major}.{minor}.{}", patch - 1)),
            "{message}"
        );
    }

    #[test]
    fn another_release_is_refused_whichever_way_it_differs() {
        let (major, minor, patch) = oldest();
        assert!(refused(version(major, minor + 1, 0)));
        assert!(refused(version(major, minor - 1, patch)));
        assert!(refused(version(major + 1, minor, patch)));
    }

    /// The floor is the post-quantum transport, 0.12.18: a 0.12.17 node has no post-quantum
    /// key exchange. It does not follow this node's version, and may only move on purpose, with
    /// the UI's update notice beside it.
    #[test]
    fn the_floor_is_the_post_quantum_transport() {
        use crate::constants::{
            ENDED_PAIRS_SINCE, MAJOR_VERSION, MINOR_VERSION, PATCH_VERSION, PQ_TRANSPORT_SINCE,
        };
        assert_eq!(OLDEST_PEER_PROTOCOL_VERSION, (0, 12, 18));
        assert_eq!(OLDEST_PEER_PROTOCOL_VERSION, PQ_TRANSPORT_SINCE);
        assert!(ENDED_PAIRS_SINCE < OLDEST_PEER_PROTOCOL_VERSION);
        assert!(OLDEST_PEER_PROTOCOL_VERSION <= (MAJOR_VERSION, MINOR_VERSION, PATCH_VERSION));
        assert!(refused(version(0, 12, 17)));
        check_peer_protocol_version(version(0, 12, 18)).unwrap();
        check_peer_protocol_version(version(0, 12, 19)).unwrap();
    }

    #[test]
    fn an_unreadable_version_is_refused_as_unreadable() {
        let err = check_peer_protocol_version(u32::MAX).unwrap_err();
        assert_eq!(err.code(), ErrorCode::PreconnectSemverParseFailed);
    }
}
