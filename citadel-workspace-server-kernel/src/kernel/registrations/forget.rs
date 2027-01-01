//! Everything kept about a username that gives its holder something: removed when the registration
//! it was given to is gone. A new per-person record belongs in this list.
//!
//! The SDK removes what it keeps itself (contacts, stored files, group memberships) with the
//! account. Each step may run again on what an earlier run left. The member record goes last: a
//! restarted server finds by it whom it had not finished with (`settle_everyone`).

use super::forget_apps::forget_apps;
use crate::kernel::async_kernel::{AsyncWorkspaceServerKernel, UNASSIGNED_OWNER};
use crate::kernel::command_processor::app_policy_people::drop_rules_without_a_person;
use crate::kernel::command_processor::workspace_record::save_and_announce;
use crate::kernel::push_targets::PushRefused;
use crate::kernel::transaction::oauth_store::OAUTH_LOCK;
use crate::kernel::transaction::secure_links_store::LINKS_LOCK;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_types::user::username_to_cid;
use citadel_workspace_types::roles::OWNER_ROLE_ID;
use citadel_workspace_types::structs::{User, Workspace};

pub(super) async fn forget<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    {
        let _guard = OAUTH_LOCK.lock().await;
        // Every code and token stands on its grant.
        backend.save_oauth_grants(username, &[]).await?;
    }
    {
        let _guard = LINKS_LOCK.lock().await;
        backend.forget_in_links(username).await?;
    }
    forget_apps(kernel, username).await?;
    drop_rules_without_a_person(kernel, "", Some(username_to_cid(username))).await?;
    crate::kernel::telemetry::forget_user(kernel, username).await?;
    backend.delete_wake_prefs(username).await?;
    if let Some(host) = kernel.push_targets() {
        host.forget_member(username)
            .await
            .map_err(|PushRefused(why)| {
                NetworkError::msg(format!("push targets of {username}: {why}"))
            })?;
    }
    if let Some(mailbox) = kernel.mailbox() {
        mailbox
            .forget_account(username_to_cid(username))
            .await
            .map_err(|e| NetworkError::msg(format!("mailboxes of {username}: {e:?}")))?;
    }
    backend.forget_uploader(username).await?;
    forget_in_nodes(kernel, username).await?;
    forget_member(kernel, username).await
}

async fn forget_in_nodes<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _nodes_guard = backend.lock_nodes().await;
    let mut nodes = backend.get_all_nodes().await?;
    let mut changed = false;
    for node in nodes.values_mut() {
        let before = node.members.len();
        node.members.retain(|member| member != username);
        changed |= node.members.len() != before;
    }
    if changed {
        backend.save_nodes(&nodes).await?;
    }
    Ok(())
}

/// Workspace memberships, then the member record with every role, grant and profile entry. A ban
/// is not a right, and stays.
async fn forget_member<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _workspace_guard = backend.lock_workspaces().await;
    for (id, mut workspace) in backend.get_all_workspaces().await? {
        let owned = workspace.owner_id == username;
        if !owned && !workspace.members.iter().any(|m| m == username) {
            continue;
        }
        workspace.members.retain(|member| member != username);
        if owned {
            workspace.owner_id = next_owner(kernel, &id, &workspace).await?;
        }
        save_and_announce(kernel, &id, workspace, None).await?;
    }
    let Some(user) = backend.get_user(username).await? else {
        return Ok(());
    };
    if user.is_banned() {
        let mut banned = User::new(username.to_string(), username.to_string());
        banned.banned = true;
        return backend.insert_user(username.to_string(), banned).await;
    }
    backend.remove_user(username).await.map(|_| ())
}

/// The first member who is an Owner too and whose account stands; without one the workspace is unowned, as before anyone
/// claimed it, and whoever has its master password may claim it.
async fn next_owner<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    workspace_id: &str,
    workspace: &Workspace,
) -> Result<String, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    for member in &workspace.members {
        let user = backend.get_user(member).await?;
        if !super::stands(kernel, member).await? {
            continue;
        }
        if user.is_some_and(|user| user.role_id_in(workspace_id) == Some(OWNER_ROLE_ID)) {
            return Ok(member.clone());
        }
    }
    Ok(UNASSIGNED_OWNER.to_string())
}
