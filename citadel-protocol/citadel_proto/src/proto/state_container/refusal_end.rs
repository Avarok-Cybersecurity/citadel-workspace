//! What a packet refused on a reliable, ordered transport ends on this side
//! (`packet_processor::refusal`): the P2P connection it belongs to, reported with the reason.

use super::includes::*;
use super::P2PDisconnectReason;
use citadel_link::IntegrityFailure;

impl<R: Ratchet> StateContainerInner<R> {
    /// Whether message group `group_id` already reached the ordered channel of `target_cid`
    /// (delivered, or held behind an earlier group).
    pub(crate) fn message_has_arrived(&self, target_cid: u64, group_id: u64) -> bool {
        self.get_endpoint_container(target_cid)
            .is_ok_and(|endpoint| endpoint.to_ordered_local_channel.has_arrived(group_id))
    }

    /// Ends the P2P connection `connection_id` with `peer_cid` for `failure`; not a newer one
    /// that has replaced it.
    ///
    /// A connection with an attached direct route has a task that reports its end
    /// (`link::p2p::disconnect_task`), and the signal goes to it. One that only ever ran over
    /// the relay has none: its signal is returned, for the caller to report
    /// (`link::p2p::disconnect_report::report_now`). `None` too when there was no connection.
    pub(crate) fn end_virtual_connection_for_integrity(
        &mut self,
        peer_cid: u64,
        connection_id: Ticket,
        failure: IntegrityFailure,
    ) -> Option<P2PDisconnectSignal> {
        let vconn = self
            .active_virtual_connections
            .get_mut(&peer_cid)
            .filter(|vconn| vconn.p2p_connection_id == connection_id);
        let Some(vconn) = vconn else {
            log::warn!(target: "citadel", "The connection with {peer_cid} that refused a packet ({failure:?}) is already gone");
            return None;
        };
        let signal = P2PDisconnectSignal {
            peer_cid,
            reason: P2PDisconnectReason::Integrity(failure),
            ticket: None,
            disconnect_token: Some(DisconnectToken {
                cid: vconn.connection_type.get_session_cid(),
                connection_id: vconn.p2p_connection_id,
            }),
        };
        let notifier = vconn
            .endpoint_container
            .as_mut()
            .and_then(EndpointChannelContainer::take_p2p_disconnect_notifier);
        let _ = self.end_virtual_connection(peer_cid);
        match notifier {
            Some(notifier) => notifier.send(signal).err(),
            None => Some(signal),
        }
    }
}
