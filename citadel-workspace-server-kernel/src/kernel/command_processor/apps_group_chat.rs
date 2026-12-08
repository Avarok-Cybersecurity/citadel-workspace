//! `SetGroupChatMember`: a peer group's installs follow who is in the group. The kernel cannot see
//! a peer group, so a `GroupChat` install names its members; when one joins or leaves, a member
//! the install already names says so, and the install reaches the joiner, or stops reaching the
//! one who left, from then on. Its store is keyed by the group's id (`group:<id>`), so the
//! calendar is the same one before and after. The other members are told to read their installs
//! again (apps_notice.rs), so a page that lost one drops it.

use super::apps::{finish, Answer, Caller, Step};
use super::apps_ihttp_target::reaches;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::apps_store::APPS_LOCK;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::apps::InstallScope;
use citadel_workspace_types::apps_install::{AppInstall, AppsRefusal};
use citadel_workspace_types::apps_responses::AppsResponse;

/// `install` with `username` in or out of its members; None if that changes nothing. Pure.
pub(super) fn with_member(
    install: &AppInstall,
    username: &str,
    member: bool,
) -> Option<AppInstall> {
    let InstallScope::GroupChat { members, .. } = &install.scope else {
        return None;
    };
    if members.iter().any(|m| m == username) == member {
        return None;
    }
    let mut next = install.clone();
    if let InstallScope::GroupChat { members, .. } = &mut next.scope {
        if member {
            members.push(username.to_string());
        } else {
            members.retain(|m| m != username);
        }
    }
    Some(next)
}

pub(super) async fn set_group_chat_member<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    group_id: &str,
    username: &str,
    member: bool,
) -> Answer {
    finish(set_member(kernel, caller, group_id, username, member).await)
}

async fn set_member<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    group_id: &str,
    username: &str,
    member: bool,
) -> Step<AppsResponse> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = APPS_LOCK.lock().await;
    let callers: Vec<AppInstall> = backend
        .all_app_installs()
        .await?
        .into_iter()
        .filter(
            |i| matches!(&i.scope, InstallScope::GroupChat { group_id: g, .. } if g == group_id),
        )
        .filter(|i| i.scope.named_members().iter().any(|m| m == caller.user))
        .collect();
    if callers.is_empty() {
        return Err(AppsRefusal::Unavailable.into());
    }
    let mut changed = Vec::new();
    for install in &callers {
        let Some(next) = with_member(install, username, member) else {
            continue;
        };
        // An emptied group, or a name no scope may hold: the last member uninstalls instead.
        if next.scope.scope_key().is_none() {
            return Err(AppsRefusal::Policy.into());
        }
        if member && !reaches(kernel, &next, username).await? {
            return Err(AppsRefusal::ScopeOutsideAudience.into());
        }
        changed.push(next);
    }
    for next in &changed {
        backend.save_app_install(next).await?;
    }
    Ok(AppsResponse::GroupChatMemberSet {
        group_id: group_id.to_string(),
        username: username.to_string(),
        member,
        install_ids: changed.into_iter().map(|i| i.id).collect(),
    })
}
