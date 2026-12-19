//! The resigning end of a link (P2P.md §6.2, §6.3): a client whose C2S session ended
//! involuntarily carries each link that resumes by proof, whole, to its next session, which takes
//! it up and resumes it by proof through the server. The application's `PeerChannel` is the
//! link's own and never closes: what it sends meanwhile waits in the link's feed, and goes once
//! the peer commits the resume. No key exchange runs.

use super::feed_carry::CarriedFeed;
use super::parked_links::{report_all, CarriedLink, ParkedLinks};
use crate::constants::MAX_OUTGOING_UNPROCESSED_REQUESTS;
use crate::proto::link::reattach::v3::p2p::gate;
use crate::proto::link::ManagedLinks;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;
use crate::proto::session_unsent::{forward_to_sender, Feed};
use crate::proto::state_container::{StateContainerInner, VirtualConnectionType};
use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
use std::sync::atomic::Ordering;

/// The ending `session`'s links that resume by proof go to the node's `parked` links, when it
/// ended involuntarily on a node whose links are `managed`, under a server that routes P2P resumes;
/// the rest end with it, as before. Its
/// caller holds the session manager's lock, so what it needs from there is passed in.
pub(crate) fn carry<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    state: &mut StateContainerInner<R>,
    managed: Option<&ManagedLinks>,
    parked: &ParkedLinks<R>,
) {
    if session.is_server || !session.ended_involuntarily.load(Ordering::SeqCst) {
        return;
    }
    if !gate::takes_part(state.adjacent_protocol_version) {
        return;
    }
    let (Some(links), Some(cid)) = (managed, session.session_cid.get()) else {
        return;
    };
    let carried: Vec<_> = state
        .take_resumable_links()
        .into_iter()
        .map(|(peer_cid, vconn, closing)| CarriedLink {
            peer_cid,
            vconn,
            closing,
        })
        .collect();
    if carried.is_empty() {
        return;
    }
    log::info!(target: "citadel", "C2S session {cid} ended involuntarily; {} link(s) parked for its next session", carried.len());
    parked.park(
        cid,
        carried,
        links.clock().clone(),
        links.reattach_grace(),
        session.kernel_tx.clone(),
    );
}

/// A new session of an account takes up the links its previous session carried, and resumes
/// each through the server, when the server takes part in reattach v3.
pub(crate) fn adopt<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    let Some(cid) = session.session_cid.get() else {
        return;
    };
    let carried = session.session_manager.parked_links().take(cid);
    if carried.is_empty() {
        return;
    }
    let server_version = inner_state!(session.state_container).adjacent_protocol_version;
    if !gate::takes_part(server_version) {
        log::warn!(target: "citadel", "The server cannot route P2P resumes; {} parked link(s) of {cid} end", carried.len());
        report_all(&session.kernel_tx, cid, carried);
        return;
    }
    for link in carried {
        let session = session.clone();
        spawn!(async move { take_up(&session, cid, link).await });
    }
}

async fn take_up<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    cid: u64,
    link: CarriedLink<R>,
) {
    let carry = link
        .vconn
        .endpoint_container
        .as_ref()
        .and_then(|endpoint| endpoint.feed_carry.clone());
    let feed = match carry {
        Some(carry) => citadel_io::time::timeout(P2P_STAGE_TIMEOUT, carry.take())
            .await
            .ok()
            .flatten(),
        None => None,
    };
    let Some(feed) = feed else {
        log::warn!(target: "citadel", "The feed of {cid}'s link with {} was never handed over; it ends", link.peer_cid);
        report_all(&session.kernel_tx, cid, vec![link]);
        return;
    };
    let peer_cid = link.peer_cid;
    let mut vconn = link.vconn;
    rebind(session, &mut vconn, feed);
    inner_mut_state!(session.state_container).adopt_link((peer_cid, vconn, link.closing));
    super::resume_relayed::present(session, peer_cid).await;
}

/// Points the link's feed at `session`: a new hop and message sender, bound to it.
fn rebind<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    vconn: &mut crate::proto::state_container::VirtualConnection<R>,
    feed: CarriedFeed,
) {
    let v_conn: VirtualConnectionType = vconn.connection_type;
    let carry = vconn
        .endpoint_container
        .as_mut()
        .and_then(|endpoint| endpoint.feed_carry.as_mut())
        .map(|carry| {
            *carry = carry.rebound(session.ended_involuntarily.clone());
            carry.clone()
        });
    let (to_sender, requests) =
        crate::proto::outbound_sender::channel(MAX_OUTGOING_UNPROCESSED_REQUESTS);
    let credit = feed.credit.clone();
    let hop = forward_to_sender(
        feed.from_ratchet,
        to_sender,
        inner!(session.stopper_tx).subscribe(),
        session.kernel_tx.clone(),
        v_conn,
        feed.credit,
        carry,
    );
    spawn!(async move {
        let _ = hop.await;
    });
    CitadelSession::spawn_message_sender_function(
        session.clone(),
        v_conn,
        requests,
        Feed::HandsOverOnStop(credit),
    );
}
