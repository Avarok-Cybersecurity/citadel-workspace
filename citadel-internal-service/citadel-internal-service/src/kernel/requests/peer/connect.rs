use crate::kernel::requests::HandledRequestResult;
use crate::kernel::session_route::deliver;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::InternalServiceRequest;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{Ratchet, TrafficClass};
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::PeerConnect {
        request_id,
        cid,
        peer_cid,
        udp_mode,
        session_security_settings,
        peer_session_password,
        turn,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };

    super::answer::remember_peer_session_password(
        this,
        cid,
        peer_cid,
        peer_session_password.as_ref(),
    );
    info!(target: "citadel", "[PeerConnect] *** RECEIVED PeerConnect REQUEST *** cid={}, peer_cid={}, request_id={:?}", cid, peer_cid, request_id);

    let dialled = super::dial::dial(
        this,
        super::dial::Dial {
            cid,
            peer_cid,
            udp_mode,
            session_security_settings,
            peer_session_password,
            turn,
            // A window's PeerConnect opens the chat; a call's own dial says so (media/redial.rs).
            intent: TrafficClass::Reliable,
            request_id: Some(request_id),
        },
    )
    .await;
    // Delivered here rather than returned: the dispatcher sends a handler's answer only after the
    // handler returns, and the path's changes must not reach the window before the success they
    // change (the acceptor's side keeps the same order, responses/peer_channel_created.rs).
    if deliver(&this.tx_to_localhost_clients, &[uuid], dialled.response).is_empty() {
        warn!(target: "citadel", "[PeerConnect] connection {uuid} is gone; the answer for {cid} -> {peer_cid} was dropped");
    }
    if let Some(path_changes) = dialled.path_changes {
        path_changes.start();
    }
    None
}
