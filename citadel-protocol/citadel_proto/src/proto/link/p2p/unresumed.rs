//! What becomes of a parked link that this end does not resume: it ends and is reported once, by
//! its connection's id, or stays parked for the peer to resume.

use crate::proto::disconnect_tracker::DisconnectToken;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::{NodeResult, PeerEvent};
use crate::proto::peer::peer_layer::{PeerConnectionType, PeerResponse, PeerSignal};
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;

/// Ends the link with `peer_cid` here, as its unresumed end, and reports it.
pub(super) fn end<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>, peer_cid: u64) {
    let Some(session_cid) = session.session_cid.get() else {
        return;
    };
    let ended = {
        let mut state = inner_mut_state!(session.state_container);
        let ended = state.end_virtual_connection(peer_cid);
        let _ = state.fail_transfers_with_peer(peer_cid, "the link was not resumed");
        ended
    };
    let Some(ended) = ended else { return };
    let report = unresumed(session_cid, peer_cid, ended.p2p_connection_id);
    let _ = session.send_to_kernel(NodeResult::PeerEvent(report));
}

/// Keeps the link with `peer_cid` parked for the peer's resume of it (`park::hold`).
pub(super) fn hold<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>, peer_cid: u64) {
    let parked = inner_state!(session.state_container).current_park(peer_cid);
    if let (Some(session_cid), Some((parked, _))) = (session.session_cid.get(), parked) {
        let report = unresumed(session_cid, peer_cid, parked.connection_id);
        let _ = super::park::hold(session, peer_cid, report);
    }
}

/// The disconnect the application is sent when the link `connection_id` ends unresumed.
fn unresumed(session_cid: u64, peer_cid: u64, connection_id: Ticket) -> PeerEvent {
    PeerEvent {
        event: PeerSignal::Disconnect {
            peer_conn_type: PeerConnectionType::LocalGroupPeer {
                session_cid,
                peer_cid,
            },
            disconnect_response: Some(PeerResponse::Disconnected(format!(
                "{session_cid}'s link with {peer_cid} was not resumed"
            ))),
            disconnect_token: Some(DisconnectToken {
                cid: session_cid,
                connection_id,
            }),
            reason: None,
        },
        ticket: Ticket(0),
        session_cid,
    }
}
