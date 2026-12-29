//! `WorkspaceVpn` requests: which nodes are advertised to members as VPN servers (Workspace
//! settings → Network, docs/plans/vpn/10 §10.9). Reading and changing the policy needs
//! `ManageNetwork`. Every request is answered with a `WorkspaceVpn` response; the server's own
//! failures are logged and answered `Internal`.

#[cfg(feature = "vpn")]
pub mod advertise;
#[cfg(feature = "vpn")]
pub mod confirm;
#[cfg(feature = "vpn")]
pub mod exit;
pub mod exit_config;
#[cfg(test)]
mod exit_config_tests;
#[cfg(feature = "vpn")]
pub mod issuer;
#[cfg(feature = "vpn")]
pub mod live;
#[cfg(all(test, feature = "vpn"))]
mod test_offer;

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
pub(crate) const NOT_BUILT: &str = "this workspace's server was built without VPN";

/// Whether this server was built with VPN. Without it, every request is answered `NotBuilt`.
const BUILT: bool = cfg!(feature = "vpn");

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
    // Before the permission: a member is told as much, so the page can say why there is no VPN.
    if !BUILT {
        return Ok(refused(Refusal::NotBuilt, NOT_BUILT.into()));
    }
    if !kernel
        .domain_operations
        .holds_workspace_permission(actor, Permission::ManageNetwork)
        .await?
    {
        return Ok(refused(Refusal::Permission, NEEDS_PERMISSION.into()));
    }
    let backend = &kernel.domain_operations.backend_tx_manager;
    let candidates = candidates(kernel);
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
            drop(_guard);
            // Members are sent the new list; a failure leaves the saved policy saved.
            #[cfg(feature = "vpn")]
            {
                kernel
                    .vpn_advertiser()
                    .allow_through_relays(policy.allow_citadel_relays);
                if let Err(err) = issuer::issue(kernel).await {
                    warn!(target: "citadel", "[WorkspaceVpn] the new list was not sent: {err}");
                }
            }
            policy.clone()
        }
    };
    Ok(Answer::Policy {
        candidates: vpn_candidate_rows(&policy, candidates),
        policy,
        hosted: HOSTED,
        own_turn: crate::kernel::workspace_turn::has_own(kernel).await?,
    })
}

/// Applies the stored policy's relay choice to the node's relay, at start-up.
#[cfg(feature = "vpn")]
pub(crate) async fn apply_stored_relay_choice<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<(), NetworkError> {
    let policy = kernel
        .domain_operations
        .backend_tx_manager
        .workspace_vpn_policy()
        .await?
        .unwrap_or_else(VpnAdvertisePolicy::unchosen);
    kernel
        .vpn_advertiser()
        .allow_through_relays(policy.allow_citadel_relays);
    Ok(())
}

/// The members whose own `Hello`, read on their client-server lane, says they are VPN servers.
#[cfg(feature = "vpn")]
fn candidates<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Vec<VpnServerCandidate> {
    kernel.vpn_advertiser().candidates()
}

/// A build without VPN reads no member's VPN roles, so no node can be advertised.
#[cfg(not(feature = "vpn"))]
fn candidates<R: Ratchet + Send + Sync + 'static>(
    _kernel: &AsyncWorkspaceServerKernel<R>,
) -> Vec<VpnServerCandidate> {
    Vec::new()
}
