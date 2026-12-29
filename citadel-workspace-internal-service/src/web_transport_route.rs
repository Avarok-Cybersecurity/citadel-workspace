//! The workspace protocol's question for the WebTransport edge a session's server chose, and
//! the answer the agent reads off the session's link (citadel-internal-service's
//! kernel/web_transport), which measures it as a standby path. Frames are
//! `WorkspaceProtocolPayload` as JSON, as workspace_relays.rs's are.
//!
//! Only an agent started with `--webtransport measure` or `upgrade` asks. A workspace server older than the
//! question cannot parse it and never answers, and the agent's wait for the answer ends.

use citadel_internal_service::kernel::web_transport::probe_native::NativeProber;
use citadel_internal_service::kernel::web_transport::{
    RouteSignal, WebTransportRoute, WebTransportRouteCodec, WebTransportTrust, WebTransportUpgrade,
};
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{Ratchet, WebTransportPathTrust};
use citadel_workspace_types::web_transport_route as wire;
use citadel_workspace_types::workspace_turn::{WorkspaceTurnRequest, WorkspaceTurnResponse};
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};
use std::sync::Arc;

/// Every answer this reads names this key; a frame without it is not parsed, so the workspace
/// traffic the agent forwards is not deserialised a second time.
const KEY: &[u8] = b"\"WebTransportRoute\"";

pub struct WebTransportRouteCodecJson;

/// The agent asking over this codec and measuring with the native prober, when `upgrade` says
/// to measure or to move onto the path; `Off` leaves the service without either, so nothing is
/// asked or dialled. The edge's datagram pair answers are read off the link whatever `upgrade`
/// says: each carries a credential, which never reaches a window (crate::datagram_pair).
pub fn configured<T: IOInterface, R: Ratchet>(
    service: CitadelWorkspaceService<T, R>,
    upgrade: WebTransportUpgrade,
) -> CitadelWorkspaceService<T, R> {
    service
        .with_web_transport(
            upgrade,
            Arc::new(WebTransportRouteCodecJson),
            Arc::new(NativeProber),
        )
        .with_datagram_pairs(
            Box::new(crate::datagram_pair::DatagramPairCodecJson),
            WebTransportPathTrust::WebPki,
        )
}

fn route(route: wire::WebTransportRoute) -> WebTransportRoute {
    WebTransportRoute {
        relay_id: route.relay_id,
        relay_host: route.relay_host,
        url: route.url,
        probe_url: route.probe_url,
        trust: match route.trust {
            wire::WebTransportTrust::WebPki => WebTransportTrust::WebPki,
            wire::WebTransportTrust::CertificateHashes { sha256 } => {
                WebTransportTrust::CertificateHashes(sha256)
            }
        },
        label: route.label,
        region: route.region,
        country: route.country,
    }
}

impl WebTransportRouteCodec for WebTransportRouteCodecJson {
    fn route_query(&self, tag: u64) -> Result<Vec<u8>, String> {
        let request =
            WorkspaceProtocolRequest::WorkspaceTurn(WorkspaceTurnRequest::WebTransportRoute {
                tag,
            });
        serde_json::to_vec(&WorkspaceProtocolPayload::Request(request)).map_err(|e| e.to_string())
    }

    fn classify(&self, frame: &[u8]) -> RouteSignal {
        if !frame.windows(KEY.len()).any(|w| w == KEY) {
            return RouteSignal::Unrelated;
        }
        let Ok(WorkspaceProtocolPayload::Response(response)) = serde_json::from_slice(frame) else {
            return RouteSignal::Unrelated;
        };
        let WorkspaceProtocolResponse::WorkspaceTurn(WorkspaceTurnResponse::WebTransportRoute {
            tag,
            route: offered,
            reason,
        }) = *response
        else {
            return RouteSignal::Unrelated;
        };
        RouteSignal::Answer {
            tag,
            route: offered.map(route).map(Box::new),
            reason,
        }
    }
}
