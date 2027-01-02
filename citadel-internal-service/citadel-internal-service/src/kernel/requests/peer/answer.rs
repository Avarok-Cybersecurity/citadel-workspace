//! Answering a peer's stored PeerConnect offer: the one path a window's
//! `PeerConnectAccept` and the agent's own answer (kernel/inbound_connect) share.

use crate::kernel::requests::peer::turn::set_peer_turn;
use crate::kernel::{relay_drain, CitadelWorkspaceService};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::PeerTurnConfig;
use citadel_sdk::logging::info;
use citadel_sdk::prelude::{DrainReason, PreSharedKey, Ratchet};
use citadel_sdk::responses;
use web_time::Instant;

#[cfg(test)]
#[path = "answer_tests.rs"]
mod tests;

/// Accept or decline the offer `peer_cid` made to session `cid`.
///
/// An accept when the peer is already connected is a success that sends
/// nothing: duplicate accepts (multi-tab races) must not fail after the first
/// one succeeded. A refusal is never short-circuited that way -- it would be
/// reported delivered while the peer stayed connected.
///
/// Only while no offer is waiting. A peer that offers a connection does not have the
/// one this side still lists: its link dropped without this side hearing of it (a
/// reset the server never relayed), and "already connected" answered nothing, so the
/// peer's dial waited out the SDK's timeout and tried again, for as long as the stale
/// entry lived. The accept goes out, and the new channel replaces the entry.
pub(crate) async fn answer_offer<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    accept: bool,
    turn: Option<&PeerTurnConfig>,
    peer_session_password: Option<PreSharedKey>,
) -> Result<(), String> {
    let already_connected = this
        .server_connection_map
        .read()
        .get(&cid)
        .is_some_and(|conn| conn.peers.contains_key(&peer_cid));
    let offer_waiting = this
        .pending_peer_connects
        .read()
        .is_waiting((cid, peer_cid), Instant::now());
    if answered_by_listed_link(accept, already_connected, offer_waiting) {
        info!(target: "citadel", "[PeerConnectAccept] Peer {peer_cid} already connected to {cid} - idempotent success");
        return Ok(());
    }

    let signal = this
        .pending_peer_connects
        .write()
        .take((cid, peer_cid), Instant::now())
        .ok_or_else(|| format!("No pending connection request from peer {peer_cid}"))?;

    let remote = this.remote();
    // The accepting half of the TURN config, set before the accept lets the attempt start. A
    // decline starts no attempt, so it only clears.
    let turn = if accept { turn } else { None };
    set_peer_turn(this, cid, peer_cid, turn)
        .await
        .map_err(|err| err.into_string())?;

    let ticket = responses::peer_connect(signal, accept, remote, peer_session_password)
        .await
        .map_err(|err| err.into_string())?;
    info!(target: "citadel", "[PeerConnectAccept] Sent {} to {peer_cid} for {cid}, ticket={ticket:?}",
        if accept { "accept" } else { "decline" });
    Ok(())
}

/// Whether an answer is already given by the connection this side lists, so nothing is sent:
/// an accept for a listed peer with no offer of its waiting (a duplicate accept). An offer that
/// is waiting is answered even for a listed peer -- the peer has lost the connection this side
/// still lists (see `answer_offer`) -- and a refusal always is.
pub(crate) fn answered_by_listed_link(accept: bool, listed: bool, offer_waiting: bool) -> bool {
    accept && listed && !offer_waiting
}

/// The relay config a window last gave for `cid`'s connects (on its PeerConnect
/// or PeerConnectAccept), so the agent's own answer carries the same half a
/// window's would. Memory only, and gone with the session, like the grant.
pub(crate) fn remember_window_relay<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    turn: Option<&PeerTurnConfig>,
) {
    let withdrawn = match this.server_connection_map.write().get_mut(&cid) {
        Some(conn) => {
            let withdrawn = relay_drain::withdrawn(conn.window_relay.as_ref(), turn);
            conn.window_relay = relay_to_keep(conn.window_relay.as_ref(), turn);
            withdrawn
        }
        None => return,
    };
    // A relay the workspace stopped offering (an admin disabled or deleted it).
    relay_drain::drain_relays(
        &this.supervisors,
        cid,
        &withdrawn,
        DrainReason::PolicyChange,
    );
}

/// The relay config a session keeps after a window sent `sent`. A request that carries none says
/// nothing (as `relay_drain::withdrawn` reads it): its lookup failed or was refused, or it spoke
/// for another session, so the relays an earlier request gave stay remembered, drawn as standby
/// paths and carried by the agent's own dials, until a config replaces them or the session ends.
pub(crate) fn relay_to_keep(
    held: Option<&PeerTurnConfig>,
    sent: Option<&PeerTurnConfig>,
) -> Option<PeerTurnConfig> {
    sent.or(held).cloned()
}

/// Record the peer session password a window gave `cid` for `peer_cid` (none clears it).
pub(crate) fn remember_peer_session_password<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    password: Option<&PreSharedKey>,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
        conn.peer_session_passwords.remember(peer_cid, password);
    }
}

/// The peer session password a window last gave `cid` for `peer_cid`.
pub(crate) fn peer_session_password<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> Option<PreSharedKey> {
    this.server_connection_map
        .read()
        .get(&cid)
        .and_then(|conn| conn.peer_session_passwords.for_peer(peer_cid))
}

pub(crate) fn window_relay<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Option<PeerTurnConfig> {
    this.server_connection_map
        .read()
        .get(&cid)
        .and_then(|conn| conn.window_relay.clone())
}
