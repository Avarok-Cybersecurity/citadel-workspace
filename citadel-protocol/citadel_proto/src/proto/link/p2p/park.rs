//! The surviving end of a parked link (P2P.md §6.1, PQ3, PQ4): when the server says its peer's
//! session ended involuntarily, a link that resumes by proof is parked for this node's reattach
//! grace instead of ended, and the application is told nothing. If the peer resumes it within the
//! grace, the application never sees a disconnect; if not, the link ends at the grace's end and
//! the application sees the one disconnect it would have seen at once. A park whose answered
//! resume is not confirmed within the seal deadline is given up (`resume_steps`) and ends then,
//! the peer told, as the resume it answered is gone.
//!
//! A resigning end whose own resume does not go on, because its peer is not signed in yet or it
//! answered the peer's instead (`crossed_resume`), waits as a surviving end does ([`hold`]).

use crate::proto::link::ManagedLinks;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::{NodeResult, PeerEvent};
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::vconn_park::Parked;
use citadel_crypt::ratchets::Ratchet;

/// Parks the link with `peer_cid` on `session`, holding back `report`, the disconnect the
/// application is sent if the park ends unresumed. `false` when the link does not park (no
/// managed link mode, no such link, or one that does not resume by proof): the caller ends it.
pub(crate) fn park<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    report: PeerEvent,
) -> bool {
    let Some(links) = session.session_manager.link_mode().managed().cloned() else {
        return false;
    };
    let parked = {
        let mut state = inner_mut_state!(session.state_container);
        state
            .park_virtual_connection(peer_cid)
            .and_then(|parked| Some((parked, state.parked_path(peer_cid)?)))
    };
    let Some((parked, path)) = parked else {
        return false;
    };
    log::info!(target: "citadel", "The session of peer {peer_cid} ended involuntarily; its link is parked for {:?}", links.reattach_grace());
    end_unresumed(session, &links, peer_cid, (parked, path), report);
    true
}

/// Keeps the parked link with `peer_cid`, taken up by `session`, for the peer to resume: up to
/// the grace from now. `false` when it is not parked, or the node's links are not managed.
#[cfg(not(target_family = "wasm"))]
pub(crate) fn hold<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    report: PeerEvent,
) -> bool {
    let Some(links) = session.session_manager.link_mode().managed().cloned() else {
        return false;
    };
    let Some(held) = inner_state!(session.state_container).current_park(peer_cid) else {
        return false;
    };
    end_unresumed(session, &links, peer_cid, held, report);
    true
}

/// Ends the link with `peer_cid`, and sends `report`, if the park `parked` is still its current
/// one when the grace is over or the park is given up.
fn end_unresumed<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    links: &ManagedLinks,
    peer_cid: u64,
    (parked, path): (Parked, P2pPathCell),
    report: PeerEvent,
) {
    let clock = links.clock().clone();
    let deadline = clock.now().after(links.reattach_grace());
    let weak = session.as_weak();
    let expiry = async move {
        let given_up = citadel_io::tokio::select! {
            () = clock.sleep_until(deadline) => false,
            () = path.park_slot().given_up(parked.generation) => true,
        };
        if let Some(session) = CitadelSession::upgrade_weak(&weak) {
            expire(&session, peer_cid, parked, report, given_up);
        }
    };
    spawn!(expiry);
}

fn expire<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    parked: Parked,
    report: PeerEvent,
    given_up: bool,
) {
    if !inner_mut_state!(session.state_container).end_parked(peer_cid, parked) {
        return;
    }
    if given_up {
        log::warn!(target: "citadel", "The resume of the parked link with peer {peer_cid} was not confirmed within the seal deadline; it ends");
        #[cfg(not(target_family = "wasm"))]
        super::disconnect_task::tell_the_peer_it_ended(session, peer_cid);
    } else {
        log::info!(target: "citadel", "The parked link with peer {peer_cid} was not resumed within the grace; it ends");
    }
    let _ = session.send_to_kernel(NodeResult::PeerEvent(report));
}
