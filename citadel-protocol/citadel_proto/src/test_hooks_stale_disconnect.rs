//! A client that holds its next `Disconnect` and sends it right after its next accept, on the same
//! ordered stream, so the server reads the end of the pair's last connection after the accept that
//! forged the routes for the next one (`a_leftover_disconnect_does_not_end_the_next_connection`).

use super::lock;
use crate::proto::peer::peer_layer::{PeerResponse, PeerSignal};
use crate::proto::remote::Ticket;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

static ARMED: OnceLock<Mutex<HashSet<u64>>> = OnceLock::new();
static HELD: OnceLock<Mutex<HashMap<u64, (Ticket, PeerSignal)>>> = OnceLock::new();

/// The next `Disconnect` `session_cid` sends is held, and sent right after its next accept.
pub fn hold_next_disconnect_until_accept(session_cid: u64) {
    let _ = lock(&ARMED, HashSet::new).insert(session_cid);
}

/// Whether `session_cid` holds a `Disconnect` its next accept has yet to send.
pub fn holds_a_disconnect(session_cid: u64) -> bool {
    lock(&HELD, HashMap::new).contains_key(&session_cid)
}

/// Called by `session_cid` about to send `signal`: `true` when it was held instead.
pub(crate) fn held(session_cid: Option<u64>, signal: &PeerSignal, ticket: Ticket) -> bool {
    let (Some(cid), PeerSignal::Disconnect { .. }) = (session_cid, signal) else {
        return false;
    };
    if !lock(&ARMED, HashSet::new).remove(&cid) {
        return false;
    }
    let _ = lock(&HELD, HashMap::new).insert(cid, (ticket, signal.clone()));
    true
}

/// The `Disconnect` `session_cid` held, to send right after `signal` when that is an accept.
pub(crate) fn released_by(
    session_cid: Option<u64>,
    signal: &PeerSignal,
) -> Option<(Ticket, PeerSignal)> {
    let PeerSignal::PostConnect {
        invitee_response: Some(PeerResponse::Accept(_)),
        ..
    } = signal
    else {
        return None;
    };
    lock(&HELD, HashMap::new).remove(&session_cid?)
}
