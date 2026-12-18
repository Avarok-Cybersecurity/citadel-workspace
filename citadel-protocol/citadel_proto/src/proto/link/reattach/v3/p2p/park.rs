//! Parking a P2P link across a C2S session replacement (P2P.md §6.1). A session that ended
//! involuntarily (its hold's grace expired, or the same device's newer sign-in displaced it) may
//! come back within the grace and resume its links by proof; one that ended on purpose (logout,
//! deregister, a revoked device) never does. The server marks which on the `Disconnect` it sends
//! each peer, and only to a peer that can read the mark: a node before `RESUME_V3_SINCE` cannot
//! decode a `DisconnectReason` it does not know, and would lose the whole signal.

use crate::constants::{protocol_version_at_least, RESUME_V3_SINCE};
use crate::proto::peer::negotiation::reason::DisconnectReason;

/// The reason the server's `Disconnect` carries to a peer at `peer_version` when a session ends,
/// `involuntary` or not: the park mark, or nothing as before.
pub(crate) fn disconnect_reason(
    involuntary: bool,
    peer_version: Option<u32>,
) -> Option<DisconnectReason> {
    (involuntary && protocol_version_at_least(peer_version, RESUME_V3_SINCE))
        .then_some(DisconnectReason::SessionParked)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::constants::PROTOCOL_VERSION;
    use embedded_semver::prelude::*;

    fn version(patch: usize) -> Option<u32> {
        Some(Semver::new(0, 12, patch).to_u32().unwrap())
    }

    /// Control: drop the version check, and the 0.12.14 peer is sent a mark it cannot decode;
    /// drop the `involuntary` check, and a logout parks.
    #[test]
    fn only_an_involuntary_end_marks_and_only_for_a_peer_that_reads_it() {
        let now = Some(*PROTOCOL_VERSION);
        assert_eq!(
            disconnect_reason(true, now),
            Some(DisconnectReason::SessionParked)
        );
        assert_eq!(
            disconnect_reason(true, version(15)),
            Some(DisconnectReason::SessionParked)
        );
        assert_eq!(disconnect_reason(true, version(14)), None);
        assert_eq!(disconnect_reason(true, None), None);
        assert_eq!(disconnect_reason(false, now), None);
    }
}
