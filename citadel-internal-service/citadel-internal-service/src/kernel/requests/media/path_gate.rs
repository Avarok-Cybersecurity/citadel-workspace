//! Whether a call may start on a peer connection's current path. The server's path policy
//! says which paths carry media. No client sends media over the server relay, so a call that has
//! only that to ride cannot start on any plan; where the policy denies it outright, the window is
//! told why rather than shown a transport error.

use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::MediaRefusal;
use citadel_sdk::prelude::{PathClass, Ratchet};

/// The window's reason for a call refused by the server's path policy.
pub(crate) const MEDIA_PATH_DENIED: &str =
    "a call needs a direct connection between the two devices, or a relay they both reach, and \
     there is neither yet; it can start once one connects (this workspace does not carry calls \
     through its server)";

/// The refusal of a peer too old to meet this kind of agent: it is the other kind. The window names
/// the person; the sentence is for one that does not know [`MediaRefusal`].
pub(crate) const PEER_OUTDATED: (&str, MediaRefusal) = if cfg!(target_family = "wasm") {
    (
        "this person's Citadel Agent needs an update before you can call each other",
        MediaRefusal::PeerAgentOutdated,
    )
} else {
    (
        "this person needs to reload Citadel before you can call each other",
        MediaRefusal::PeerPageOutdated,
    )
};

type Refusal = (&'static str, Option<MediaRefusal>);

/// The refusal for a path that `permits_media` or not, to a peer that is `outdated` or not, and
/// that may still change while `pending`. An outdated peer comes first: it is what the user can do
/// something about.
pub(crate) fn media_refusal(permits_media: bool, outdated: bool, pending: bool) -> Option<Refusal> {
    if outdated {
        let (reason, refusal) = PEER_OUTDATED;
        return Some((reason, Some(refusal)));
    }
    (!permits_media).then_some((
        MEDIA_PATH_DENIED,
        pending.then_some(MediaRefusal::PathPending),
    ))
}

/// `cid`'s connection to `peer_cid` refuses media on its current path: the reason, or `None`
/// (also when there is no such connection, which the open reports itself). A connection parked on
/// the server relay (its TURN route released as unused, or its campaign given up) is asked to
/// upgrade, and the call waits for it as for a first attempt.
pub(super) fn media_path_refusal<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> Option<Refusal> {
    let permits = this.peer_paths.permits(cid, peer_cid, PathClass::Media)?;
    let outdated = this.peer_paths.peer_outdated(cid, peer_cid);
    let woken = !permits
        && !outdated
        && this.peer_paths.path_parked(cid, peer_cid)
        && this
            .supervisors
            .path_control(cid, peer_cid)
            .is_some_and(|control| control.upgrade(true).is_ok());
    media_refusal(
        permits,
        outdated,
        woken || this.peer_paths.path_pending(cid, peer_cid),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_without_media_is_refused_with_its_reason() {
        assert_eq!(
            media_refusal(false, false, false),
            Some((MEDIA_PATH_DENIED, None))
        );
        assert!(MEDIA_PATH_DENIED.contains("does not carry calls through its server"));
        assert_eq!(media_refusal(true, false, false), None);
    }

    #[test]
    fn a_path_still_being_looked_for_is_said_to_be() {
        let pending = Some((MEDIA_PATH_DENIED, Some(MediaRefusal::PathPending)));
        assert_eq!(media_refusal(false, false, true), pending);
        assert_eq!(media_refusal(true, false, true), None);
    }

    #[test]
    fn a_peer_that_must_update_is_said_to_whatever_the_path_permits() {
        let refusal = Some((PEER_OUTDATED.0, Some(PEER_OUTDATED.1)));
        assert_eq!(media_refusal(true, true, false), refusal);
        assert_eq!(media_refusal(false, true, true), refusal);
    }
}
