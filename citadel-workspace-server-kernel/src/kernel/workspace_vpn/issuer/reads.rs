//! What the issuer reads about members: whether one holds `UseVpn`, and the identity each
//! published, whose digest the list binds.

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::external_apps::facts::member_facts;
use citadel_identity::{server_id, MlDsa65Pk};
use citadel_logging::{debug, warn};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::structs::Permission;
use std::collections::HashMap;

/// Whether member `user_id` holds `UseVpn` now.
pub(crate) async fn holds_use_vpn<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
) -> Result<bool, NetworkError> {
    kernel
        .domain_operations
        .holds_workspace_permission(user_id, Permission::UseVpn)
        .await
}

/// Whether `user_id` is a member in good standing now.
pub(super) async fn belongs<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
) -> Result<bool, NetworkError> {
    Ok(member_facts(kernel, user_id).await?.live)
}

pub(super) async fn uses_vpn<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
) -> bool {
    holds_use_vpn(kernel, user_id).await.unwrap_or_else(|err| {
            warn!(target: "citadel", "[WorkspaceVpn] UseVpn of {user_id} unreadable, so no list: {err}");
            false
        })
}

/// The identity fingerprint of each of `cids` that published one.
pub(super) async fn fingerprints<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cids: &[u64],
) -> HashMap<u64, [u8; 32]> {
    let mut found = HashMap::new();
    for cid in cids {
        match kernel.published_identities().published(*cid).await {
            Ok(Some(published)) => match MlDsa65Pk::from_bytes(&published.identity_key) {
                Ok(pk) => {
                    found.insert(*cid, server_id(&pk));
                }
                Err(err) => {
                    warn!(target: "citadel", "[WorkspaceVpn] {cid}'s identity key is unreadable: {err:?}")
                }
            },
            Ok(None) => {
                debug!(target: "citadel", "[WorkspaceVpn] {cid} published no identity; not listed")
            }
            Err(err) => {
                warn!(target: "citadel", "[WorkspaceVpn] {cid}'s identity unreadable: {err}")
            }
        }
    }
    found
}
