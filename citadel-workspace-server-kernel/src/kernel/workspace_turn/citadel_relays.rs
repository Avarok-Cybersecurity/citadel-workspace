//! `CitadelRelays`: Citadel's relays for a member's agent, as `GetIceServers` mints them, in the
//! tagged `Relays` answer an agent consumes. Eligibility, `OnlyOurs` and the host's source are
//! exactly `GetIceServers`'s (`ice_servers_for`); only the envelope differs.

use super::no_relays;
use citadel_workspace_types::workspace_turn::{
    WorkspaceRelayGrant, WorkspaceTurnRefusal as Refusal, WorkspaceTurnResponse,
};
use citadel_workspace_types::WorkspaceProtocolResponse;

/// `GetIceServers`'s answer as the `Relays` answer to `tag`.
pub(crate) fn relays_from(answer: WorkspaceProtocolResponse, tag: u64) -> WorkspaceTurnResponse {
    match answer {
        WorkspaceProtocolResponse::IceServers {
            ice_servers,
            expires_at,
        } => WorkspaceTurnResponse::Relays {
            tag,
            grant: Some(WorkspaceRelayGrant {
                ice_servers,
                expires_at,
                only_ours: false,
            }),
            reason: None,
            refusal: None,
        },
        WorkspaceProtocolResponse::IceServersUnavailable { reason } => {
            no_relays(tag, (Refusal::NoneConfigured, reason))
        }
        WorkspaceProtocolResponse::Error(reason) => no_relays(tag, (Refusal::Internal, reason)),
        other => no_relays(
            tag,
            (
                Refusal::Internal,
                format!("unexpected relay answer: {other:?}"),
            ),
        ),
    }
}
