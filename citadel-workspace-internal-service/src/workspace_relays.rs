//! The workspace protocol's questions for a workspace's own TURN servers (Workspace settings →
//! Network), and the answers the agent reads off the session's link
//! (citadel-internal-service's kernel/workspace_relays). An answer carries credentials: the
//! kernel keeps it from the windows.
//!
//! Frames are `WorkspaceProtocolPayload` as JSON, as apps_authority.rs's are.

use citadel_internal_service::kernel::workspace_relays::{
    IceServer, RelaySignal, WorkspaceRelayCodec, WorkspaceRelays,
};
use citadel_workspace_types::workspace_turn::{WorkspaceTurnRequest, WorkspaceTurnResponse};
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};

/// Every answer this reads names this key; a frame without it is not parsed, so the workspace
/// traffic the agent forwards is not deserialised a second time.
const KEY: &[u8] = b"\"Relays\"";

pub struct WorkspaceRelaysCodec;

/// Citadel's relays (what `GetIceServers` mints), asked for by the agent itself
/// (citadel-internal-service's kernel/citadel_relays) and answered, like the workspace's, with a
/// tagged `Relays`.
pub struct CitadelRelaysCodec;

fn query(request: WorkspaceTurnRequest) -> Result<Vec<u8>, String> {
    let request = WorkspaceProtocolRequest::WorkspaceTurn(request);
    serde_json::to_vec(&WorkspaceProtocolPayload::Request(request)).map_err(|e| e.to_string())
}

fn ice_server(ice: citadel_workspace_types::ice::IceServer) -> IceServer {
    IceServer {
        urls: ice.urls,
        username: ice.username,
        credential: ice.credential,
        label: ice.label,
        region: ice.region,
        priority: ice.priority,
        country: ice.country,
    }
}

impl WorkspaceRelayCodec for WorkspaceRelaysCodec {
    fn member_relays_query(&self, tag: u64) -> Result<Vec<u8>, String> {
        query(WorkspaceTurnRequest::MemberRelays { tag })
    }

    fn test_relay_query(&self, server_id: &str, tag: u64) -> Result<Vec<u8>, String> {
        query(WorkspaceTurnRequest::TestRelay {
            id: server_id.to_string(),
            tag,
        })
    }

    fn classify(&self, frame: &[u8]) -> RelaySignal {
        classify(frame)
    }
}

impl WorkspaceRelayCodec for CitadelRelaysCodec {
    fn member_relays_query(&self, tag: u64) -> Result<Vec<u8>, String> {
        query(WorkspaceTurnRequest::CitadelRelays { tag })
    }

    fn test_relay_query(&self, _: &str, _: u64) -> Result<Vec<u8>, String> {
        Err("Citadel's relays are not tested from a member's agent".to_string())
    }

    fn classify(&self, frame: &[u8]) -> RelaySignal {
        classify(frame)
    }
}

/// A `Relays` answer, whichever question it answers; anything else is unrelated.
fn classify(frame: &[u8]) -> RelaySignal {
    if !frame.windows(KEY.len()).any(|w| w == KEY) {
        return RelaySignal::Unrelated;
    }
    let Ok(WorkspaceProtocolPayload::Response(response)) = serde_json::from_slice(frame) else {
        return RelaySignal::Unrelated;
    };
    let WorkspaceProtocolResponse::WorkspaceTurn(WorkspaceTurnResponse::Relays {
        tag,
        grant,
        reason,
        ..
    }) = *response
    else {
        return RelaySignal::Unrelated;
    };
    RelaySignal::Answer {
        tag,
        grant: grant.map(|g| WorkspaceRelays {
            ice_servers: g.ice_servers.into_iter().map(ice_server).collect(),
            expires_at: g.expires_at,
            only_ours: g.only_ours,
        }),
        reason,
    }
}
