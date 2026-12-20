//! A peer that seals its own `PeerSignal` under the pair's keys and sends it as a relayed frame,
//! so the server forwards it unread instead of rebuilding it (`a_forged_park_mark_does_not_park`).
//! No node sends a signal this way; a receiver refuses any that arrives so.

use super::lock;
use crate::proto::outbound_primary::OutboundPrimaryStreamSender;
use crate::proto::packet_crafter::peer_cmd::craft_peer_signal_endpoint;
use crate::proto::peer::peer_layer::PeerSignal;
use crate::proto::remote::Ticket;
use crate::proto::state_container::VirtualConnection;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::crypto::SecurityLevel;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

static SEALING: OnceLock<Mutex<HashSet<u64>>> = OnceLock::new();
static REFUSED: OnceLock<Mutex<HashMap<u64, usize>>> = OnceLock::new();

/// Every `Disconnect` `session_cid` sends from now on is sealed under the pair's keys and sent
/// to the peer as a relayed frame, and nothing else is done with it.
pub fn send_peer_signals_sealed(session_cid: u64) {
    let _ = lock(&SEALING, HashSet::new).insert(session_cid);
}

/// How many signals sealed by a peer `session_cid` has refused.
pub fn peer_signals_refused(session_cid: u64) -> usize {
    lock(&REFUSED, HashMap::new)
        .get(&session_cid)
        .copied()
        .unwrap_or(0)
}

/// Called by a client that refused a signal a peer sealed.
pub(crate) fn refused(session_cid: u64) {
    *lock(&REFUSED, HashMap::new).entry(session_cid).or_default() += 1;
}

/// Called by `session_cid` dispatching `signal`: `true` when it was sent sealed instead.
pub(crate) fn sent_sealed<R: Ratchet>(
    session_cid: Option<u64>,
    links: &HashMap<u64, VirtualConnection<R>>,
    stream: &OutboundPrimaryStreamSender,
    signal: &PeerSignal,
    ticket: Ticket,
    timestamp: i64,
    security_level: SecurityLevel,
) -> bool {
    let PeerSignal::Disconnect { peer_conn_type, .. } = signal else {
        return false;
    };
    if !session_cid.is_some_and(|cid| lock(&SEALING, HashSet::new).contains(&cid)) {
        return false;
    }
    let target = peer_conn_type.get_original_target_cid();
    let Some(ratchet) = links
        .get(&target)
        .and_then(|vconn| vconn.get_endpoint_ratchet(None))
    else {
        return false;
    };
    let packet = craft_peer_signal_endpoint(
        &ratchet,
        signal.clone(),
        ticket,
        timestamp,
        target,
        security_level,
    );
    stream.unbounded_send(packet).is_ok()
}
