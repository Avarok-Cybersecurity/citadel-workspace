//! The server's `Hello` to one connection: the list and its own offer to a `UseVpn` holder, and
//! to one that spoke the server's answer (07 §7.10).

use super::protocol;
use super::reads::uses_vpn;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::workspace_vpn::advertise::{member_hello, SentList};
use citadel_logging::warn;
use citadel_sdk::citadel_negotiation::Hello;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_sdk::vpn::citadel_vpn::ServerSays;
use citadel_workspace_types::workspace_vpn::VpnAdvertisePolicy;

/// The admin's choice of nodes, or none chosen yet.
pub(super) async fn policy<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<VpnAdvertisePolicy, NetworkError> {
    Ok(kernel
        .domain_operations
        .backend_tx_manager
        .workspace_vpn_policy()
        .await?
        .unwrap_or_else(VpnAdvertisePolicy::unchosen))
}

/// The server's `Hello` to member `user_id`, with the list there is now if it holds `UseVpn`.
pub(super) async fn hello_to<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
    says: Option<ServerSays>,
) -> Hello {
    let own = kernel.vpn_exit().offer();
    let uses = uses_vpn(kernel, user_id).await;
    let list = kernel.vpn_advertiser().state.lock().list.clone();
    let identity = kernel.server_identity().as_ref();
    let list = list
        .as_ref()
        .zip(identity)
        .map(|(signed, identity)| SentList {
            signed,
            key: identity.key().public_key(),
        });
    let records = match says {
        Some(_) => records_default(kernel).await,
        None => None,
    };
    member_hello(protocol(), list, own.as_ref(), uses, says, records)
}

/// The workspace's setting for connection records; while it is unreadable nothing is said of it,
/// and a node goes on by what it was told.
async fn records_default<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Option<bool> {
    let store = &kernel.domain_operations.backend_tx_manager;
    match store.workspace_vpn_records_default().await {
        Ok(set) => Some(set == Some(true)),
        Err(err) => {
            warn!(target: "citadel", "[WorkspaceVpn] the setting for connection records is unreadable: {err}");
            None
        }
    }
}
