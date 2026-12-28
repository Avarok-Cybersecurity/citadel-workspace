//! A dial refused as "already connected".
//!
//! The words are the SDK's, of a link it holds, or the peer's, of one it holds. Neither says that
//! this agent can use the link: it can only with the channel it was given when the link was
//! made, which its entry for the contact holds. So the dial's answer is "already connected" when
//! the contact is listed, and nothing else is:
//!
//! - a contact whose link the SDK is still resuming is not connected yet;
//! - a link the SDK holds and no entry does cannot be used by anyone: it is ended, and the
//!   contact is dialled afresh, by the key exchange that proves who it is;
//! - with no link here, it is the peer that holds one: the dial failed.
//!
//! A link being made reaches the SDK a moment before its channel reaches the agent, so an entry is
//! waited for first.

use super::dial::{connect, Dial, ALREADY_CONNECTED};
use crate::kernel::peer_path::HeldForward;
use crate::kernel::reconnect::carried::{self, Carried};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, PeerConnectFailure};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{ProtocolRemoteExt, ProtocolRemoteTargetExt, Ratchet};
use std::time::Duration;

/// How long the channel of a link the SDK just made may take to reach the agent.
const LISTED_WITHIN: Duration = Duration::from_secs(5);
const LOOK_EVERY: Duration = Duration::from_millis(100);

/// The lead of the failure for a contact whose link the SDK is still resuming.
pub(crate) const STILL_RESUMING: &str = "The link is still being resumed with peer";
/// The lead of the failure for a link that only the peer holds.
pub(crate) const HELD_BY_THE_PEER: &str =
    "This device holds no link, and one is still held by peer";

/// What a refusal as "already connected" comes to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum KeptLink {
    /// The contact is listed: its link can be used.
    Listed,
    /// The SDK is still resuming the link.
    Resuming,
    /// The SDK held a link no entry had, and it was ended: the contact can be dialled.
    Ended,
    /// No link is held here, or what is could not be read or ended.
    NotHere,
}

/// What is known of the contact when its dial was refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Held {
    listed: bool,
    carried: bool,
    /// Whether the SDK holds a link with it; `None` when it could not be asked.
    by_sdk: Option<bool>,
}

/// What to do about it; [`KeptLink::Ended`] is still to be done.
fn judge(held: Held) -> KeptLink {
    match held {
        Held { listed: true, .. } => KeptLink::Listed,
        Held { carried: true, .. } => KeptLink::Resuming,
        Held {
            by_sdk: Some(true), ..
        } => KeptLink::Ended,
        _ => KeptLink::NotHere,
    }
}

/// Whether `response` is a dial's refusal as "already connected". The SDK may put its own words
/// before it.
pub(crate) fn refused_as_connected(response: &InternalServiceResponse) -> bool {
    matches!(response, InternalServiceResponse::PeerConnectFailure(failure)
        if failure.message.contains(ALREADY_CONNECTED))
}

/// The answer to `request`, whose dial was refused as already connected: that of the dial made
/// again when a link no entry has was ended for it.
pub(super) async fn answer<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request: Dial,
    path_changes: &mut Option<HeldForward>,
) -> InternalServiceResponse {
    let (cid, peer_cid, request_id) = (request.cid, request.peer_cid, request.request_id);
    let kept = settle(this, cid, peer_cid).await;
    if kept == KeptLink::Ended {
        let response = connect(this, request, path_changes).await;
        if !refused_as_connected(&response) {
            return response;
        }
    }
    InternalServiceResponse::PeerConnectFailure(PeerConnectFailure {
        cid,
        message: message(kept, peer_cid),
        request_id,
    })
}

/// The words of the answer when no new dial follows.
pub(crate) fn message(kept: KeptLink, peer_cid: u64) -> String {
    let lead = match kept {
        KeptLink::Listed => ALREADY_CONNECTED,
        KeptLink::Resuming => STILL_RESUMING,
        KeptLink::Ended | KeptLink::NotHere => HELD_BY_THE_PEER,
    };
    format!("{lead} {peer_cid}")
}

/// Finds out what became of `cid`'s contact `peer_cid`, whose dial was refused as already
/// connected, and ends a link that only the SDK holds.
async fn settle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> KeptLink {
    let entry = || {
        let lock = this.server_connection_map.read();
        lock.get(&cid).map_or((false, false), |conn| {
            (
                conn.peers.contains_key(&peer_cid),
                conn.carried.contains_key(&peer_cid),
            )
        })
    };
    let until = citadel_io::time::Instant::now() + LISTED_WITHIN;
    while entry() == (false, false) && citadel_io::time::Instant::now() < until {
        citadel_io::time::sleep(LOOK_EVERY).await;
    }
    if entry().1 {
        // Lists it again if the link resumed meanwhile.
        let _: Carried = carried::look(this, cid, peer_cid).await;
    }
    let by_sdk = carried::holds(this, cid, peer_cid).await;
    let (listed, carried) = entry();
    let kept = judge(Held {
        listed,
        carried,
        by_sdk,
    });
    info!(target: "citadel", "[PeerConnect] {cid} -> {peer_cid} was refused as already connected: {kept:?}");
    if kept != KeptLink::Ended {
        return kept;
    }
    let ended = match this.remote().find_target(cid, peer_cid).await {
        Ok(link) => link.disconnect().await,
        Err(err) => Err(err),
    };
    match ended {
        Ok(_) => KeptLink::Ended,
        Err(err) => {
            warn!(target: "citadel", "[PeerConnect] {cid}: the link with {peer_cid} that no entry has could not be ended: {err:?}");
            KeptLink::NotHere
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn held(listed: bool, carried: bool, by_sdk: Option<bool>) -> KeptLink {
        judge(Held {
            listed,
            carried,
            by_sdk,
        })
    }

    #[test]
    fn only_a_listed_contact_is_connected() {
        assert_eq!(held(true, false, Some(true)), KeptLink::Listed);
        for (carried, by_sdk) in [
            (true, Some(true)),
            (false, Some(true)),
            (false, Some(false)),
            (false, None),
        ] {
            assert_ne!(held(false, carried, by_sdk), KeptLink::Listed);
        }
    }

    #[test]
    fn a_link_only_the_sdk_holds_is_ended() {
        assert_eq!(held(false, false, Some(true)), KeptLink::Ended);
    }

    #[test]
    fn a_link_being_resumed_or_not_read_is_left_alone() {
        assert_eq!(held(false, true, Some(true)), KeptLink::Resuming);
        assert_eq!(held(false, false, None), KeptLink::NotHere);
        assert_eq!(held(false, false, Some(false)), KeptLink::NotHere);
    }
}
