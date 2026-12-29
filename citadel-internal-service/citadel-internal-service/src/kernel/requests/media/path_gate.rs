//! Whether a call may start on a peer connection's current path. The server's path policy
//! says which paths carry media. No client sends media over the server relay (media rides the
//! datagram channel, which only a P2P path has), so a call that has only that to ride cannot start
//! on any plan, even one whose policy lets the relay carry media: it waits for a P2P path, and is
//! told why rather than shown a transport error. Before, a relay that the policy let carry media
//! passed this gate, woke nothing, and failed five seconds later waiting for a datagram channel.

use super::wake::{on_parked, Parked};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::MediaRefusal;
use citadel_sdk::prelude::{P2pPath, Ratchet, TrafficClass};
use web_time::Instant;

/// The window's reason for a call refused by the server's path policy.
pub(crate) const MEDIA_PATH_DENIED: &str =
    "a call needs a direct connection between the two devices, or a relay they both reach, and \
     there is neither yet; it can start once one connects (this workspace does not carry calls \
     through its server)";

/// The reason for a call refused once the attempts it woke have ended without a path. It is the
/// one a VPN or a firewall that blocks every path gets, so it says so.
pub(crate) const MEDIA_NO_PATH_FOUND: &str =
    "no direct connection or relay between the two devices could be made, so the call cannot \
     start; a VPN or firewall on either side may be blocking it. Try again later, or from \
     another network";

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

/// Whether media rides a connection on `path` whose policy `permits` media there, with its
/// datagram pair `pair_up` or not. Media rides the connection's datagram channel: on the server
/// relay the only one is a datagram pair through our relay, which carries media under the rule the
/// policy gives the relay. Without an up pair a call there waits for a path, exactly as one the
/// policy keeps off the relay does.
pub(crate) fn media_rides(permits: bool, path: P2pPath, pair_up: bool) -> bool {
    permits && (path != P2pPath::ServerRelay || pair_up)
}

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
/// upgrade for media (relay-first, where both ends agreed media's stage order), and the call
/// waits for it as for a first attempt; once per wake (wake.rs), after which the call is told
/// there is no path.
pub(super) fn media_path_refusal<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> Option<Refusal> {
    let pair_up = this
        .server_connection_map
        .read()
        .get(&cid)
        .is_some_and(|conn| conn.hellos.pair_up(peer_cid));
    let permits = this.peer_paths.carries_media(cid, peer_cid, pair_up)?;
    let outdated = this.peer_paths.peer_outdated(cid, peer_cid);
    let parked = !permits && !outdated && this.peer_paths.path_parked(cid, peer_cid);
    let woken = match parked.then(|| wake_parked(this, cid, peer_cid)) {
        Some(Parked::Spent) => return Some((MEDIA_NO_PATH_FOUND, None)),
        Some(Parked::Wake(_)) => this
            .supervisors
            .path_control(cid, peer_cid)
            .is_some_and(|control| control.upgrade_for(TrafficClass::Unreliable, true).is_ok()),
        None => false,
    };
    media_refusal(
        permits,
        outdated,
        woken || this.peer_paths.path_pending(cid, peer_cid),
    )
}

/// Decides, and records, whether a call wakes `cid`'s parked connection to `peer_cid` (wake.rs).
fn wake_parked<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> Parked {
    let last_attempt = this.peer_paths.last_attempt(cid, peer_cid);
    let mut wakes = this.peer_paths.wakes();
    let decision = on_parked(
        wakes.get(&(cid, peer_cid)).copied(),
        last_attempt,
        Instant::now(),
    );
    if let Parked::Wake(wake) = decision {
        wakes.insert((cid, peer_cid), wake);
    }
    decision
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_rides_the_relay_only_on_an_up_pair_the_policy_lets_our_relay_carry() {
        use citadel_sdk::prelude::P2pPath::{Direct, ServerRelay};
        assert!(
            !media_rides(true, ServerRelay, false),
            "the relay alone has no datagrams"
        );
        assert!(
            media_rides(true, ServerRelay, true),
            "an up pair carries them"
        );
        assert!(
            !media_rides(false, ServerRelay, true),
            "the pair is our relay: its rule holds"
        );
        assert!(media_rides(true, Direct, false));
        assert!(!media_rides(false, Direct, true));
    }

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
