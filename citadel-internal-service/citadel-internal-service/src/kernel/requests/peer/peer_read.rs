//! Reading a peer connection's inbound messages, whichever side made the connection: the dialler
//! (dial.rs) and the acceptor (responses/peer_channel_created.rs) share this one loop.
//!
//! The stream ending IS the connection ending, so its end is reported like the SDK's own
//! `PeerSignal::Disconnect` (responses/peer_ended.rs): the peer leaves the session's peers, ILM
//! stops counting it connected, the supervisor redials it and the windows stop showing it.
//! Before, the end was only logged, and a connection whose SDK report came first stayed in the
//! map dead (PR #358's CI: "0 connected peers" for the rest of the run, nothing redialled).

use crate::kernel::conversations::command::plain_for_the_agent;
use crate::kernel::reconnect::instance::{Instance, PeerEnd};
use crate::kernel::responses::peer_connection_ended;
use crate::kernel::session_route::SessionRoute;
use crate::kernel::CitadelWorkspaceService;
use crate::telemetry::span::{peer_span, spawn_in_span};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, MessageNotification};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{PeerChannelRecvHalf, Ratchet};
use futures::StreamExt;
use uuid::Uuid;

/// Read `peer_cid`'s connection `instance` into session `cid`, until it ends.
pub(crate) fn spawn_read_stream<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    route: SessionRoute,
    mut stream: PeerChannelRecvHalf<R>,
    (cid, peer_cid): (u64, u64),
    instance: Option<Instance>,
    request_id: Option<Uuid>,
) {
    let this = this.clone();
    let ilm = this.ilm_hosts.clone();
    spawn_in_span(peer_span(cid, peer_cid), async move {
        info!(target:"citadel","[P2P-RECV] Reading peer {peer_cid}'s messages to {cid} ({instance:?})");
        // Read receipts travel on the live link only; a new link says the last one again.
        if ilm.get(cid).is_some() {
            this.conversations
                .repeat_last_read(&this, cid, peer_cid)
                .await;
        }
        while let Some(message) = stream.next().await {
            info!(target:"citadel","[P2P-RECV] Received P2P message! cid={cid}, peer_cid={peer_cid}, msg_len={}", message.len());
            let arrived = MessageNotification {
                message: message.into_buffer().into(),
                cid,
                peer_cid,
                request_id,
            };
            // A hosted account's ILM frames go to its ILM (kernel/ilm).
            let Err(raw) = ilm.feed(arrived) else {
                continue;
            };
            // Receipts, the readiness probe, typing and presence come outside ILM (they are
            // worth nothing late): the account's agent takes them as it takes them from ILM.
            if ilm.get(cid).is_some() && plain_for_the_agent(&raw.message) {
                let _taken = this.conversations.delivered(&this, raw).await;
                continue;
            }
            // To every connection attached to the session, and to nobody else: never a
            // broadcast, which once handed the decrypted body of a P2P message to every other
            // session multiplexed through this agent. If nobody is attached, ILM is the layer
            // that retries (kernel/session_route.rs).
            let delivered = route.send(InternalServiceResponse::MessageNotification(raw));
            if delivered.is_empty() {
                warn!(target:"citadel","[P2P-RECV] No window attached to CID {cid}; ILM will retry");
            }
        }
        info!(target:"citadel","[P2P-RECV] P2P read stream ended for cid={cid} from peer={peer_cid} ({instance:?})");
        let end = PeerEnd::Reported(instance);
        if let Err(err) = peer_connection_ended(&this, cid, peer_cid, end).await {
            warn!(target:"citadel","[P2P-RECV] {cid}: reporting the end of {peer_cid}'s connection failed: {err:?}");
        }
    });
}
