//! The workspace protocol's question for a datagram pair seat, and the answer the agent reads off
//! the session's link (citadel-internal-service's kernel/datagram_pairs), which never lets it
//! reach a window: its grant's URL is a credential. Frames are `WorkspaceProtocolPayload` as
//! JSON, as web_transport_route.rs's are.

use citadel_internal_service::kernel::datagram_pairs::{
    DatagramPairCodec, PairSeatGrant, PairSignal,
};
use citadel_workspace_types::workspace_turn::{WorkspaceTurnRequest, WorkspaceTurnResponse};
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};

/// Every answer this reads names this key; a frame without it is not parsed. It is also in the
/// question, which the server never echoes to a window.
const KEY: &[u8] = b"\"DatagramPair\"";

pub struct DatagramPairCodecJson;

impl DatagramPairCodec for DatagramPairCodecJson {
    fn seat_query(
        &self,
        tag: u64,
        peer: &str,
        nonce: &str,
        relay_id: Option<&str>,
    ) -> Result<Vec<u8>, String> {
        let request = WorkspaceProtocolRequest::WorkspaceTurn(WorkspaceTurnRequest::DatagramPair {
            tag,
            peer: peer.to_string(),
            nonce: nonce.to_string(),
            relay_id: relay_id.map(str::to_string),
        });
        serde_json::to_vec(&WorkspaceProtocolPayload::Request(request)).map_err(|e| e.to_string())
    }

    fn classify(&self, frame: &[u8]) -> PairSignal {
        if !frame.windows(KEY.len()).any(|w| w == KEY) {
            return PairSignal::Unrelated;
        }
        let Ok(WorkspaceProtocolPayload::Response(response)) = serde_json::from_slice(frame) else {
            return PairSignal::Unrelated;
        };
        let WorkspaceProtocolResponse::WorkspaceTurn(WorkspaceTurnResponse::DatagramPair {
            tag,
            grant,
            ..
        }) = *response
        else {
            return PairSignal::Unrelated;
        };
        PairSignal::Answer {
            tag,
            grant: grant.map(|g| PairSeatGrant {
                relay_id: g.relay_id,
                url: g.url,
                expires_at: g.expires_at,
                renew_by: g.renew_by,
            }),
        }
    }
}
