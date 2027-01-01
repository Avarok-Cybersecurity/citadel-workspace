//! A person's part in the workspace's apps: the installs that name them, those they made, what
//! they allowed, what they asked for, and their reviews.

use crate::kernel::apps::storage::StorageRoot;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::command_processor::apps_lifecycle::end_install;
use crate::kernel::transaction::apps_social_store::SOCIAL_LOCK;
use crate::kernel::transaction::apps_store::APPS_LOCK;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::apps::InstallScope;
use citadel_workspace_types::apps_install::AppInstall;

/// Named in the apps' log as who ended an install. Not a username: it has no `@`.
const ACCOUNTS_ACTOR: &str = "workspace-accounts";

/// Recorded as who made an install whose maker is gone. No username is empty.
const NO_INSTALLER: &str = "";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Fate {
    Keep,
    Change(Box<AppInstall>),
    End,
}

/// What becomes of `install` without `username`: one for them alone, or for a chat between two,
/// ends; one for several people goes on without them, handed to the first of those left if they
/// made it. Pure.
pub(super) fn without_person(install: &AppInstall, username: &str) -> Fate {
    let others: Vec<String> = install
        .scope
        .named_members()
        .iter()
        .filter(|member| *member != username)
        .cloned()
        .collect();
    let named = others.len() != install.scope.named_members().len();
    if !named && install.installed_by != username {
        return Fate::Keep;
    }
    let mut next = install.clone();
    if install.installed_by == username {
        next.installed_by = others
            .first()
            .cloned()
            .unwrap_or_else(|| NO_INSTALLER.to_string());
    }
    if named {
        match &mut next.scope {
            InstallScope::Users(members) | InstallScope::GroupChat { members, .. }
                if !others.is_empty() =>
            {
                *members = others;
            }
            _ => return Fate::End,
        }
    }
    Fate::Change(Box::new(next))
}

pub(super) async fn forget_apps<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let now = crate::kernel::external_apps::now_ms()?;
    {
        let _guard = APPS_LOCK.lock().await;
        for install in backend.all_app_installs().await? {
            match without_person(&install, username) {
                Fate::Keep => {}
                Fate::Change(next) => change(kernel, &install, &next).await?,
                Fate::End => end_install(kernel, ACCOUNTS_ACTOR, now, &install, true).await?,
            }
        }
        backend.purge_app_data_of(username).await?;
        backend
            .save_user_apps(username, &Default::default())
            .await?;
    }
    let _guard = SOCIAL_LOCK.lock().await;
    let mut asks = backend.app_asks().await?;
    let before = asks.len();
    asks.retain(|ask| ask.asked_by != username);
    if asks.len() != before {
        backend.save_app_asks(&asks).await?;
    }
    for app_id in backend.reviewed_apps().await? {
        let mut reviews = backend.app_reviews(&app_id).await?;
        let before = reviews.len();
        reviews.retain(|review| review.author != username);
        if reviews.len() != before {
            backend.save_app_reviews(&app_id, &reviews).await?;
        }
    }
    Ok(())
}

/// Store `next` in place of `install`. An install for named people is listed, and its data kept,
/// under who they are: without one of them it is a new listing, and the old data goes.
async fn change<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    install: &AppInstall,
    next: &AppInstall,
) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let (old, new) = (install.scope.scope_key(), next.scope.scope_key());
    if old == new {
        return backend.save_app_install(next).await;
    }
    let scope_key = old.ok_or_else(|| NetworkError::msg("An install's scope has no key"))?;
    backend.remove_app_install(install).await?;
    backend
        .purge_app_storage(&StorageRoot {
            app_id: install.app_id.clone(),
            scope_key,
        })
        .await?;
    backend.save_app_install(next).await
}
