//! A link resumed across a C2S session's replacement re-sends what the peer lacks (P2P.md §6.3,
//! SWAP.md §3 Redial): each end tells the other, sealed in the resume, how many of its messages
//! it has delivered in order, and each sends again, sealed afresh, every journaled message from
//! that count on, ahead of anything new. The peer's ordered channel delivers each once.

use super::virtual_connections::resealer;
use super::StateContainerInner;
use citadel_crypt::ratchets::Ratchet;

impl<R: Ratchet> StateContainerInner<R> {
    /// How many of `peer_cid`'s messages this end has delivered in order.
    pub(crate) fn delivered_from(&self, peer_cid: u64) -> Option<u64> {
        let endpoint = self.get_endpoint_container(peer_cid).ok()?;
        Some(endpoint.to_ordered_local_channel.delivered())
    }

    /// The peer holds every message of the link below `received`: the rest are sent again on the
    /// link's route. Returns how many were, or `None` when the link or its route is gone.
    pub(crate) fn resend_from(&self, peer_cid: u64, received: u64) -> Option<usize> {
        let route = self.get_preferred_stream(peer_cid)?.clone();
        let endpoint = self.get_endpoint_container(peer_cid).ok()?;
        let reseal = resealer(
            endpoint.ratchet_manager.get_ratchet(None),
            self.time_tracker,
        );
        let mut journal = endpoint.link_journal.lock();
        let held = journal.ack_below(received);
        let resent = journal.replay_onto(&route, reseal);
        log::info!(target: "citadel", "Link with {peer_cid} resumed: {held} message(s) the peer holds, {resent} re-sent");
        Some(resent)
    }
}
