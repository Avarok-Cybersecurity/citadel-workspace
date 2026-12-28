//! The routes a server relays a peer pair's traffic on.
//!
//! A server forges a pair's routes when the responder accepts a connect request, and marks them
//! inactive when either side ends the connection, or when either side refuses the exchange the
//! accept was for before one completed on them. Only a live forged route carries relayed packets
//! or a key exchange: that is the server's record that both peers consented to this pair.

use super::VirtualConnection;
use crate::proto::disconnect_tracker::DisconnectToken;
use crate::proto::outbound_sender::OutboundPrimaryStreamSender;
use crate::proto::outbound_udp_sender::OutboundUdpSender;
use crate::proto::remote::Ticket;
use crate::proto::session_map::SessionKey;
use citadel_crypt::ratchets::Ratchet;
use std::collections::HashMap;
use std::sync::atomic::Ordering;

mod record;

pub(crate) use record::ForgedBy;
pub use record::ForgedRoute;

/// How an end that is already connected to the peer begins its refusal of a second accept
/// ("not starting a second exchange"): the one refusal that is never of the pair's link.
pub(crate) const ALREADY_CONNECTED: &str = "Already connected to peer";

/// The refusal an end already connected to `peer_cid` gives a second accept.
pub(crate) fn already_connected(peer_cid: u64) -> String {
    format!("{ALREADY_CONNECTED} {peer_cid}")
}

/// Ends this session's live route to `peer_cid` if `refused` refuses the last exchange accepted
/// over it that was still open and none has completed on it: the pair holds no link and no
/// exchange, so a later dial is not one over a live link. Never on a refusal whose `error` says the refusing end is already
/// connected to the peer: its link rides these routes (workspace #382, where such a refusal ended
/// a live channel's relay). Returns whether it ended.
pub(crate) fn end_refused_route<R: Ratchet>(
    routes: &HashMap<u64, VirtualConnection<R>>,
    peer_cid: u64,
    refused: Ticket,
    error: &str,
) -> bool {
    let Some(route) = routes.get(&peer_cid) else {
        return false;
    };
    let Some(forged) = route.forged.as_ref() else {
        return false;
    };
    let session_cid = route.connection_type.get_session_cid();
    if route.relay_route().is_none() {
        return false;
    }
    if error.starts_with(ALREADY_CONNECTED) {
        if forged.awaits(refused) {
            log::info!(target: "citadel", "{session_cid} refused the accept on {refused} as already connected to {peer_cid}; the pair's routes are kept");
        }
        return false;
    }
    if !forged.refused_by(refused) {
        return false;
    }
    log::info!(target: "citadel", "{session_cid} refused the exchange with {peer_cid} on {refused} before one completed; the pair's routes end");
    route.is_active.store(false, Ordering::SeqCst);
    true
}

/// Puts `route` in `routes` as the route to `peer_cid`, which a server forged. Over an existing
/// route it updates that route in place, keeping its `is_active`: replacing the entry dropped the
/// old route, and a route's drop marks its `is_active` ended. Returns whether one existed.
pub(crate) fn forge_route<R: Ratchet>(
    routes: &mut HashMap<u64, VirtualConnection<R>>,
    peer_cid: u64,
    mut route: VirtualConnection<R>,
) -> bool {
    let Some(existing) = routes.get_mut(&peer_cid) else {
        routes.insert(peer_cid, route);
        return false;
    };
    existing.connection_type = route.connection_type;
    existing.sender = route.sender.take();
    existing.peer_session_init_time = route.peer_session_init_time.take();
    existing.peer_device = route.peer_device.take();
    existing.forged = route.forged.take();
    existing.is_active.store(true, Ordering::SeqCst);
    true
}

impl<R: Ratchet> VirtualConnection<R> {
    /// The senders a server relays this pair's packets on: `None` unless the server forged the
    /// route and the connection is still live.
    pub(crate) fn relay_route(
        &self,
    ) -> Option<&(Option<OutboundUdpSender>, OutboundPrimaryStreamSender)> {
        if !self.is_active.load(Ordering::SeqCst) {
            return None;
        }
        self.sender.as_ref()
    }
}

/// The session at the other end of the route to `peer_cid`, if the server forged one: the
/// device a relayed signal or packet on it goes to.
pub(crate) fn route_end<R: Ratchet>(
    vconns: &HashMap<u64, VirtualConnection<R>>,
    peer_cid: u64,
) -> Option<SessionKey> {
    let device = vconns.get(&peer_cid)?.peer_device?;
    Some(SessionKey::new(peer_cid, device))
}

/// Whether a disconnect naming `token`, from this session about its route to `peer_cid`, ends a
/// connection other than the one the route carries: a leftover from the pair's last connection,
/// sent by its own end on its own C2S connection and so unordered against the next dial, which
/// must not end the routes forged for the next one. As the clients' `is_stale_disconnect`, a
/// disconnect naming no connection, or about no route, is not.
pub(crate) fn ends_another_connection<R: Ratchet>(
    routes: &HashMap<u64, VirtualConnection<R>>,
    peer_cid: u64,
    token: Option<&DisconnectToken>,
) -> bool {
    let forged = routes
        .get(&peer_cid)
        .and_then(|route| route.forged.as_ref());
    match (token, forged) {
        (Some(token), Some(forged)) => forged.carries_other_than(token),
        _ => false,
    }
}

/// A disconnect naming `token` was honoured on the route to `peer_cid`: its connection has ended,
/// so a copy of it arriving after the pair's next accept is provably a leftover.
pub(crate) fn connection_ended<R: Ratchet>(
    routes: &HashMap<u64, VirtualConnection<R>>,
    peer_cid: u64,
    token: Option<&DisconnectToken>,
) {
    let forged = routes
        .get(&peer_cid)
        .and_then(|route| route.forged.as_ref());
    if let (Some(token), Some(forged)) = (token, forged) {
        forged.ended(token);
    }
}

/// Whether a server relays a key exchange from this session to `peer_cid`: only along a live route
/// it forged for the pair, which exists only after the peer accepted this session's request.
pub(crate) fn admits_key_exchange<R: Ratchet>(
    routes: &HashMap<u64, VirtualConnection<R>>,
    peer_cid: u64,
) -> bool {
    routes
        .get(&peer_cid)
        .and_then(VirtualConnection::relay_route)
        .is_some()
}

#[cfg(test)]
mod tests;
