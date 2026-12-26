//! What a P2P connection is being made for (topology P3c), from the application's connect
//! (`SetPeerConnectIntent`) to the connection's first path attempt.
//!
//! The application records the intent before it dials; the connection's launch takes it, once,
//! and a connection made for a call asks its first attempt to be a media one
//! (`MoveSlot::ask_media_attempt`). Where both ends agreed stage orders at their key exchange,
//! the first attempt then meets the peer like every later one, the two ends exchange whether
//! their attempt is for a call, and both run media's order when either is
//! (`link::p2p::order::rendezvous`). Kept per session and per peer, beside the attempt's TURN
//! config, and consumed like it: nothing outlives the connection it was recorded for.

use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::TrafficClass;

use crate::proto::state_container::StateContainerInner;

/// Records `traffic` as what the next connection with `peer_cid` is for. Reliable traffic is
/// what a connection is for by default, so it withdraws an earlier intent rather than being kept.
pub(crate) fn record<R: Ratchet>(
    state: &mut StateContainerInner<R>,
    peer_cid: u64,
    traffic: TrafficClass,
) {
    match traffic {
        TrafficClass::Unreliable => {
            let _ = state.peer_connect_intents.insert(peer_cid, traffic);
        }
        TrafficClass::Reliable => {
            let _ = state.peer_connect_intents.remove(&peer_cid);
        }
    }
}

/// Takes the intent recorded for the connection with `peer_cid`: whether it is for a call.
pub(crate) fn take_for_call<R: Ratchet>(state: &mut StateContainerInner<R>, peer_cid: u64) -> bool {
    state.peer_connect_intents.remove(&peer_cid) == Some(TrafficClass::Unreliable)
}

#[cfg(test)]
#[path = "connect_intent_tests.rs"]
mod tests;
