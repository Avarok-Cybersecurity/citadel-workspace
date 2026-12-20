//! The one version gate of reattach v3 for P2P (P2P.md §9). Release 0.12.15 ships C2S v3 alone,
//! so P2P resumption starts at `P2P_RESUME_SINCE` (0.12.16), not at `RESUME_V3_SINCE`. Every part
//! of it asks here: the offers (and so a new route joining by proof and the journal on every
//! route), the park mark on a server's `Disconnect`, the server routing a `P2pResume`, and a client
//! carrying its links to its next session. A peer or server before it is sent none of them, and
//! its pairs behave as they did before v3.

use crate::constants::protocol_version_at_least;
pub(crate) use crate::constants::P2P_RESUME_SINCE as SINCE;

/// Whether a node announcing `version` takes part in P2P resumption.
pub(crate) fn takes_part(version: Option<u32>) -> bool {
    protocol_version_at_least(version, SINCE)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::constants::{PROTOCOL_VERSION, RESUME_V3_SINCE};
    use embedded_semver::prelude::*;

    fn version(patch: usize) -> Option<u32> {
        Some(Semver::new(0, 12, patch).to_u32().unwrap())
    }

    /// The released 0.12.15 speaks C2S v3 but no P2P resumption. Control: gate on
    /// `RESUME_V3_SINCE` again, and the 0.12.15 case takes part.
    #[test]
    fn a_c2s_v3_release_takes_no_part_in_p2p_resumption() {
        assert!(protocol_version_at_least(version(15), RESUME_V3_SINCE));
        assert!(!takes_part(version(15)));
        assert!(!takes_part(version(14)));
        assert!(!takes_part(None));
        assert!(takes_part(version(16)));
        assert!(takes_part(Some(*PROTOCOL_VERSION)));
    }
}
