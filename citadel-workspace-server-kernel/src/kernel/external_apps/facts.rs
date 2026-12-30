//! The member's standing, read fresh for every pq-oauth decision (formats §1: never cached).

use super::rules::MemberFacts;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::identity_binding::IDENTITY_BINDING_KEY;
use crate::kernel::registrations;
use crate::WORKSPACE_ROOT_ID;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::structs::{MetadataValue, User};
use std::collections::HashSet;

/// `user_id`'s standing in this workspace now: whether they are still a member in good standing,
/// the workspace-wide permissions any grant could need, and whether a binding is stored.
pub async fn member_facts<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
) -> Result<MemberFacts, NetworkError> {
    let ops = &kernel.domain_operations;
    let user: Option<User> = ops.backend_tx_manager.get_user(user_id).await?;
    let Some(user) = user else {
        return Ok(MemberFacts::gone());
    };
    let member = ops
        .backend_tx_manager
        .get_workspace(WORKSPACE_ROOT_ID)
        .await?
        .is_some_and(|w| w.members.iter().any(|m| m == user_id));
    if user.is_banned() || !member || !registrations::stands(kernel, user_id).await? {
        return Ok(MemberFacts::gone());
    }
    let mut held = HashSet::new();
    for permission in MemberFacts::permissions_to_read() {
        if ops.holds_workspace_permission(user_id, permission).await? {
            held.insert(permission);
        }
    }
    Ok(MemberFacts {
        live: true,
        held,
        has_identity_binding: matches!(
            user.metadata.get(IDENTITY_BINDING_KEY),
            Some(MetadataValue::String(text)) if !text.is_empty()
        ),
    })
}

/// The account's display name, for the consent screen and the profile grant.
pub async fn display_name<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
) -> Result<Option<String>, NetworkError> {
    let user = kernel
        .domain_operations
        .backend_tx_manager
        .get_user(user_id)
        .await?;
    Ok(user.map(|u| u.name))
}
