//! Forwards what the server sends a session to every localhost client attached to it.
//!
//! One reader per C2S channel. Connect starts one; a reconnect starts one for the new
//! channel, since the old one ends with the link it was reading.

use crate::kernel::apps::net::grants::GrantCache;
use crate::kernel::identity::challenge::ChallengeWaiters;
use crate::kernel::ilm::IlmRegistry;
use crate::kernel::multipath::ServerFrameRoutes;
use crate::kernel::notices::wake::LiveWakes;
use crate::kernel::session_route::SessionRoute;
use crate::kernel::workspace_relays::WorkspaceRelayCache;
use crate::kernel::CitadelWorkspaceService;
use crate::telemetry::TelemetryUplink;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, MessageNotification};
use citadel_sdk::prelude::{PeerChannelRecvHalf, Ratchet};
use futures::StreamExt;
use std::sync::Arc;
use uuid::Uuid;

/// What reads each frame before the session's windows, in order; each may keep a frame.
/// `telemetry` keeps the answers to the agent's own uploads (telemetry/uplink); `grants` the
/// answers to host egress's questions about installs, and is told the link is up
/// (kernel/apps/net/grants.rs); `challenges` the server's identity answers the agent waits on;
/// `server_frames` every server-operation frame, for the session's multipath server path
/// (kernel/multipath/c2s_demux.rs); `ilm` the server's listing notices (kernel/ilm/listing_notice.rs);
/// `relays` every answer carrying the workspace's TURN credentials (kernel/workspace_relays);
/// `web_transport` every WebTransport route answer (kernel/web_transport); `pairs` every datagram
/// pair answer, whose grant is a credential (kernel/datagram_pairs); `wakes` the server's
/// wake notices (kernel/notices/wake.rs).
pub(crate) struct Readers {
    telemetry: Option<Arc<TelemetryUplink>>,
    grants: Option<Arc<GrantCache>>,
    challenges: Option<Arc<ChallengeWaiters>>,
    server_frames: Arc<ServerFrameRoutes>,
    ilm: Arc<IlmRegistry>,
    relays: Option<Arc<WorkspaceRelayCache>>,
    citadel: Option<Arc<crate::kernel::citadel_relays::CitadelRelays>>,
    web_transport: Option<Arc<crate::kernel::web_transport::WebTransportStandby>>,
    pairs: Option<Arc<crate::kernel::datagram_pairs::DatagramPairs>>,
    wakes: Option<Arc<dyn LiveWakes>>,
}

impl Readers {
    /// Whether `frame` goes on to the session's windows.
    fn pass_on(&self, cid: u64, frame: &[u8]) -> bool {
        self.telemetry
            .as_ref()
            .is_none_or(|t| t.on_server_frame(cid, frame))
            && self
                .grants
                .as_ref()
                .is_none_or(|g| g.on_server_frame(cid, frame))
            && self
                .challenges
                .as_ref()
                .is_none_or(|c| c.on_server_frame(cid, frame))
            && self.relays_pass_on(cid, frame)
            && self
                .web_transport
                .as_ref()
                .is_none_or(|w| w.on_server_frame(cid, frame))
            && self
                .pairs
                .as_ref()
                .is_none_or(|p| p.on_server_frame(cid, frame))
            && self.ilm.on_server_frame(cid, frame)
            && self
                .wakes
                .as_ref()
                .is_none_or(|w| w.on_server_frame(cid, frame))
            && self.server_frames.on_server_frame(cid, frame)
    }
}

impl Readers {
    /// Both relay caches read every relay answer (each resolves only its own tags), so neither
    /// may stop the frame before the other has seen it.
    fn relays_pass_on(&self, cid: u64, frame: &[u8]) -> bool {
        let caches = [
            self.relays.as_deref(),
            self.citadel.as_deref().map(|c| &c.cache),
        ];
        crate::kernel::citadel_relays::pass_relay_answer(caches.into_iter().flatten(), cid, frame)
    }
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    pub(crate) fn c2s_readers(&self) -> Readers {
        Readers {
            telemetry: self.telemetry.clone(),
            grants: self.apps.net.as_ref().map(|net| net.grants.clone()),
            challenges: self.identity.as_ref().map(|id| id.waiters.clone()),
            server_frames: self.server_frames.clone(),
            ilm: self.ilm_hosts.clone(),
            relays: self.workspace_relays.clone(),
            citadel: self.citadel_relays.clone(),
            web_transport: self.web_transport.clone(),
            pairs: self.datagram_pairs.clone(),
            wakes: Some(Arc::new(self.clone())),
        }
    }
}

/// `request_id` tags every notification with the Connect that opened the session.
/// `route` resolves the attached connections per message, so windows that attach or
/// drop while the session lives are followed (kernel/session_route.rs).
pub(crate) fn spawn<R: Ratchet>(
    route: SessionRoute,
    cid: u64,
    mut stream: PeerChannelRecvHalf<R>,
    request_id: Uuid,
    readers: Readers,
) {
    if let Some(grants) = &readers.grants {
        grants.link_up(cid);
    }
    readers.ilm.link_up(cid);
    let connection_read_stream = async move {
        while let Some(message) = stream.next().await {
            let message = message.into_buffer();
            if !readers.pass_on(cid, message.as_ref()) {
                continue;
            }
            let message = InternalServiceResponse::MessageNotification(MessageNotification {
                message: message.into(),
                cid,
                peer_cid: 0,
                request_id: Some(request_id),
            });
            if route.send(message).is_empty() {
                citadel_sdk::logging::info!(target:"citadel","No localhost connection is attached to CID {cid}; server message dropped");
            }
        }
    };

    crate::telemetry::span::spawn_in_span(
        crate::telemetry::span::session_span(cid),
        connection_read_stream,
    );
}

#[cfg(test)]
#[path = "c2s_reader_tests.rs"]
mod tests;
