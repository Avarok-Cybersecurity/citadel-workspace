//! `SetGroupChatMember`: a peer group's installs follow who is in the group. The kernel cannot see
//! a peer group, so a `GroupChat` install names its members, and the kernel cannot check a claim
//! about the group against the group itself. So it takes such a claim only from those the install
//! already trusts with the whole install: its installer, or someone who manages the workspace's
//! apps. Anyone else may say only that they themselves left. When the installer leaves, the
//! earliest-joined member still named takes the installer's place, so the group's updates go on.
//! The store is keyed by the group's id (`group:<id>`), so the calendar stays the same one; the
//! other members are told to read their installs again (apps_notice.rs).

use super::apps::{finish, Answer, Caller, Step};
use super::apps_ihttp_target::reaches;
use super::apps_member::is_manager;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::apps_store::APPS_LOCK;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::apps::InstallScope;
use citadel_workspace_types::apps_install::{AppInstall, AppsRefusal};
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::structs::Permission;

/// Whether `caller` may say `username` joined (`member`) or left `install`: its installer or an
/// apps manager may say either of anyone; a member named in it, only that they left. Pure.
pub(super) fn may_set_member(
    install: &AppInstall,
    caller: &str,
    manager: bool,
    username: &str,
    member: bool,
) -> bool {
    let leaving_myself =
        !member && username == caller && install.scope.named_members().iter().any(|m| m == caller);
    manager || install.installed_by == caller || leaving_myself
}

/// `install` with `username` in or out of its members, the installer handed to the earliest-joined
/// member left when it was they who left; None if that changes nothing. Pure.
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
            if next.installed_by == username {
                if let Some(earliest) = members.first() {
                    next.installed_by = earliest.clone();
                }
            }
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
    let manager = is_manager(kernel, caller).await?;
    let _guard = APPS_LOCK.lock().await;
    let callers: Vec<AppInstall> = backend
        .all_app_installs()
        .await?
        .into_iter()
        .filter(
            |i| matches!(&i.scope, InstallScope::GroupChat { group_id: g, .. } if g == group_id),
        )
        .filter(|i| manager || i.scope.named_members().iter().any(|m| m == caller.user))
        .collect();
    if callers.is_empty() {
        return Err(AppsRefusal::Unavailable.into());
    }
    // Each install is changed only by those it trusts; another installer's install in the same
    // group is theirs to change.
    let trusted: Vec<&AppInstall> = callers
        .iter()
        .filter(|i| may_set_member(i, caller.user, manager, username, member))
        .collect();
    if trusted.is_empty() {
        return Err(AppsRefusal::PermissionRequired(Permission::AppManage).into());
    }
    let mut changed = Vec::new();
    for install in trusted {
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
