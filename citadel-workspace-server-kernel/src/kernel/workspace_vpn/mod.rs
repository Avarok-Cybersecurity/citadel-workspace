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
mod keeps;
#[cfg(feature = "vpn")]
pub mod live;
#[cfg(all(test, feature = "vpn"))]
mod test_offer;

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_logging::{info, warn};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::workspace_vpn::{
    validate_vpn_policy, vpn_candidate_rows, VpnAdvertisePolicy, VpnServerCandidate,
    WorkspaceVpnRefusal as Refusal, WorkspaceVpnRequest as Req, WorkspaceVpnResponse as Answer,
};
#[cfg(feature = "vpn")]
use citadel_workspace_types::workspace_vpn_records::VpnServerKeeps;
use citadel_workspace_types::workspace_vpn_records::{validate_vpn_lending_start, VpnOwnServer};
use citadel_workspace_types::WorkspaceProtocolResponse;

pub(crate) const NEEDS_PERMISSION: &str =
    "Permission denied: choosing the advertised VPN servers needs ManageNetwork";
const NEEDS_USE: &str = "Permission denied: sharing a connection needs UseVpn";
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
    let (needed, without) = match request {
        Req::GetLendingStart => (Permission::UseVpn, NEEDS_USE),
        _ => (Permission::ManageNetwork, NEEDS_PERMISSION),
    };
    if !kernel
        .domain_operations
        .holds_workspace_permission(actor, needed)
        .await?
    {
        return Ok(refused(Refusal::Permission, without.into()));
    }
    let backend = &kernel.domain_operations.backend_tx_manager;
    let candidates = candidates(kernel);
    let policy = match request {
        Req::GetLendingStart => {
            let start = backend.workspace_vpn_lending_start().await?;
            return Ok(Answer::LendingStart { start });
        }
        Req::SetLendingStart { start } => {
            if let Err(reason) = validate_vpn_lending_start(start) {
                return Ok(refused(Refusal::Invalid, reason));
            }
            backend.save_workspace_vpn_lending_start(start).await?;
            return Ok(Answer::LendingStart {
                start: Some(*start),
            });
        }
        Req::SetRecordsDefault { on } => {
            let _guard = WORKSPACE_VPN_LOCK.lock().await;
            backend.save_workspace_vpn_records_default(*on).await?;
            // In force at this server's own exit before the admin is answered; the other nodes
            // are told with the next list.
            #[cfg(feature = "vpn")]
            {
                let _changed = kernel.vpn_exit().workspace_records(*on);
                issuer::reissue_soon(kernel);
            }
            info!(target: "citadel", "[WorkspaceVpn] {actor} set connection records by default to {on}");
            stored_policy(kernel).await?
        }
        Req::GetPolicy => stored_policy(kernel).await?,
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
        records_default: backend.workspace_vpn_records_default().await? == Some(true),
        own_server: own_server(kernel),
    })
}

async fn stored_policy<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<VpnAdvertisePolicy, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let stored = backend.workspace_vpn_policy().await?;
    Ok(stored.unwrap_or_else(VpnAdvertisePolicy::unchosen))
}

/// This server's own exit, while it runs.
#[cfg(feature = "vpn")]
fn own_server<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Option<VpnOwnServer> {
    kernel.vpn_exit().offer().map(|offer| VpnOwnServer {
        keeps: VpnServerKeeps {
            follows_workspace: kernel.vpn_exit().follows_workspace(),
            ..keeps::states(&offer)
        },
        label: offer.label,
    })
}

#[cfg(not(feature = "vpn"))]
fn own_server<R: Ratchet + Send + Sync + 'static>(
    _kernel: &AsyncWorkspaceServerKernel<R>,
) -> Option<VpnOwnServer> {
    None
}

/// Applies what the admins chose before to this node, at start-up: whether its relay carries VPN,
/// and whether an exit that follows the workspace records by default.
#[cfg(feature = "vpn")]
pub(crate) async fn apply_stored_choices<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<(), NetworkError> {
    let policy = stored_policy(kernel).await?;
    kernel
        .vpn_advertiser()
        .allow_through_relays(policy.allow_citadel_relays);
    let backend = &kernel.domain_operations.backend_tx_manager;
    let records = backend.workspace_vpn_records_default().await? == Some(true);
    let _changed = kernel.vpn_exit().workspace_records(records);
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
