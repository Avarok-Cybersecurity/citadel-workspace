//! The task that turns an attached route's disconnect signal into the peer's `Disconnect` over
//! C2S and the kernel's `PeerSignal::Disconnect` (`disconnect_report`), once per connection.

use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::oneshot::Receiver;

use super::disconnect_report::report_end;
use crate::proto::misc::dual_rwlock::DualRwLock;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::NodeResult;
use crate::proto::outbound_sender::UnboundedSender;
use crate::proto::peer::negotiation::reason::PeerClosing;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::P2PDisconnectSignal;

pub(super) struct DisconnectReport<R: Ratchet, T: PlatformOps> {
    pub(super) session: CitadelSession<R, T>,
    pub(super) session_cid: DualRwLock<Option<u64>>,
    pub(super) kernel_tx: UnboundedSender<NodeResult<R>>,
    pub(super) peer_closing: Option<PeerClosing>,
    pub(super) signal: Receiver<P2PDisconnectSignal>,
}

pub(super) fn report_disconnects<R: Ratchet, T: PlatformOps>(report: DisconnectReport<R, T>) {
    let DisconnectReport {
        session,
        session_cid,
        kernel_tx,
        peer_closing,
        signal,
    } = report;
    spawn!(async move {
        let Ok(signal) = signal.await else {
            return;
        };
        log::trace!(target: "citadel", "P2P disconnect notification received for peer {}: {:?}", signal.peer_cid, signal.reason);
        let tracker = session.session_manager.disconnect_tracker();
        let session_ticket = session.kernel_ticket.get();
        if !tracker.try_p2p_disconnect(session_ticket, signal.peer_cid) {
            log::trace!(target: "citadel", "Skipping P2P D/C signal - already sent for session {:?} peer {}", session_ticket, signal.peer_cid);
            return;
        }
        report_end(
            &session,
            &session_cid,
            &kernel_tx,
            peer_closing.as_ref(),
            signal,
        );
    });
}
