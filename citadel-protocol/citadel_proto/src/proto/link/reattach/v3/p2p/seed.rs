//! Whether a pair resumes by v3, and what it resumes as (P2P.md §9, PQ1): known when its signed
//! key exchange completes, before any path work.

use super::link::P2pLink;
use crate::constants::{protocol_version_at_least, RESUME_V3_SINCE};
use crate::proto::link::reattach::v3::wire::Side;
use crate::proto::link::ResponderId;
use crate::proto::peer::kex_auth::{KexAuth, PeerKexIdentity};

/// What one end of a resumable pair is.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct ResumeSeed {
    pub(crate) link: P2pLink,
    pub(crate) side: Side,
    /// The id this end issues under: its own identity key's digest.
    pub(crate) own: ResponderId,
    /// The id the peer issues under: its pinned identity key's digest.
    pub(crate) peer: ResponderId,
}

/// The id an end issues under, from the signature on its own stage: its account's identity key,
/// whether the identity or a device it certified signed.
pub(crate) fn signer_id(auth: &KexAuth) -> ResponderId {
    ResponderId::of_identity_key(&auth.identity_key)
}

/// The seed of `side`'s end of `link`, or `None` when the pair does not resume by v3: an end
/// that signed nothing has no identity to issue under, and a peer before `RESUME_V3_SINCE` (by
/// its signed version) takes no part. `own` is the id of the key this end signed its stage with.
pub(crate) fn seed(
    link: P2pLink,
    side: Side,
    own: Option<ResponderId>,
    peer: Option<&PeerKexIdentity>,
    peer_protocol_version: Option<u32>,
) -> Option<ResumeSeed> {
    let peer_identity = match peer? {
        PeerKexIdentity::Signed { identity_key, .. } => identity_key,
        PeerKexIdentity::Unsigned => return None,
    };
    if !protocol_version_at_least(peer_protocol_version, RESUME_V3_SINCE) {
        return None;
    }
    Some(ResumeSeed {
        link,
        side,
        own: own?,
        peer: ResponderId::of_identity_key(peer_identity),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::constants::PROTOCOL_VERSION;
    use embedded_semver::prelude::*;

    const LINK: P2pLink = P2pLink {
        initiator: 1,
        responder: 2,
        connection: 3,
    };
    fn own() -> ResponderId {
        ResponderId::of_identity_key(&[1; 32])
    }

    fn version(patch: usize) -> Option<u32> {
        Some(Semver::new(0, 12, patch).to_u32().unwrap())
    }

    fn signed() -> PeerKexIdentity {
        PeerKexIdentity::Signed {
            identity_key: vec![2; 32],
            device: None,
        }
    }

    /// Control: drop the version check, and the 0.12.14 peer is seeded.
    #[test]
    fn only_a_signed_pair_at_resume_v3_resumes() {
        let now = Some(*PROTOCOL_VERSION);
        let seeded = seed(LINK, Side::Initiator, Some(own()), Some(&signed()), now).unwrap();
        assert_eq!(
            (seeded.own, seeded.peer),
            (own(), ResponderId::of_identity_key(&[2; 32]))
        );
        assert_eq!(
            seed(
                LINK,
                Side::Initiator,
                Some(own()),
                Some(&signed()),
                version(14)
            ),
            None
        );
        assert_eq!(
            seed(LINK, Side::Initiator, None, Some(&signed()), now),
            None
        );
        let unsigned = PeerKexIdentity::Unsigned;
        assert_eq!(
            seed(LINK, Side::Initiator, Some(own()), Some(&unsigned), now),
            None
        );
        assert_eq!(seed(LINK, Side::Initiator, Some(own()), None, now), None);
    }
}
