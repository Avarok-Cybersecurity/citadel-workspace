//! `WorkspaceVpn` requests: which nodes are advertised to members as VPN servers (Workspace
//! settings → Network, docs/plans/vpn/10 §10.9). Reading and changing the policy needs
//! `ManageNetwork`. Every request is answered with a `WorkspaceVpn` response; the server's own
//! failures are logged and answered `Internal`.

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_logging::warn;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::workspace_vpn::{
    validate_vpn_policy, vpn_candidate_rows, VpnAdvertisePolicy, VpnServerCandidate,
    WorkspaceVpnRefusal as Refusal, WorkspaceVpnRequest as Req, WorkspaceVpnResponse as Answer,
};
use citadel_workspace_types::WorkspaceProtocolResponse;

pub(crate) const NEEDS_PERMISSION: &str =
    "Permission denied: choosing the advertised VPN servers needs ManageNetwork";
const INTERNAL: &str = "the server could not answer; try again";

/// Serialises every read-modify-write of the policy.
static WORKSPACE_VPN_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// A hosted workspace server runs on wasm32 in its host's event loop and never carries VPN
/// traffic itself.
const HOSTED: bool = cfg!(target_family = "wasm");

pub async fn process<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: &Req,
) -> Result<WorkspaceProtocolResponse, NetworkError> {
    let answer = answer(kernel, actor, request).await.unwrap_or_else(|err| {
        warn!(target: "citadel", "[WorkspaceVpn] request failed: {err}");
        refused(Refusal::Internal, INTERNAL.into())
    });
    Ok(WorkspaceProtocolResponse::WorkspaceVpn(answer))
}

fn refused(refusal: Refusal, reason: String) -> Answer {
    Answer::Refused { refusal, reason }
}

async fn answer<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: &Req,
) -> Result<Answer, NetworkError> {
    if !kernel
        .domain_operations
        .holds_workspace_permission(actor, Permission::ManageNetwork)
        .await?
    {
        return Ok(refused(Refusal::Permission, NEEDS_PERMISSION.into()));
    }
    let backend = &kernel.domain_operations.backend_tx_manager;
    let candidates = candidates();
    let policy = match request {
        Req::GetPolicy => backend
            .workspace_vpn_policy()
            .await?
            .unwrap_or_else(VpnAdvertisePolicy::unchosen),
        Req::SetPolicy { policy } => {
            if let Err(reason) = validate_vpn_policy(policy, &candidates) {
                return Ok(refused(Refusal::Invalid, reason));
            }
            let _guard = WORKSPACE_VPN_LOCK.lock().await;
            backend.save_workspace_vpn_policy(policy).await?;
            policy.clone()
        }
    };
    Ok(Answer::Policy {
        candidates: vpn_candidate_rows(&policy, candidates),
        policy,
        hosted: HOSTED,
    })
}

/// The nodes whose own `Hello` says they are VPN servers.
// @human-review: empty until the server reads its members' Hellos on their client-server
// connections (lane vpn-sdk step 4); until then no node can be advertised.
fn candidates() -> Vec<VpnServerCandidate> {
    Vec::new()
}
