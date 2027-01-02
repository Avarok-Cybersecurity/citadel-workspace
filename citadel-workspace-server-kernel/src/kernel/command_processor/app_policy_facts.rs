//! What the workspace's rules about apps leave one person, read now: the reads behind
//! `kernel::app_policy::reach`. Every answer is None in a workspace whose rules are not set up,
//! where members' roles decide instead.

use super::apps_gather::{gather, members};
use crate::handlers::domain::async_ops::AsyncPermissionOperations;
use crate::kernel::app_policy::effects::Person;
use crate::kernel::app_policy::reach::AppReach;
use crate::kernel::apps::audience::scope_reaches;
use crate::kernel::apps::facts::{GatheredFacts, ViewsNeeded};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::WORKSPACE_ROOT_ID;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::app_needs::{needs_of, AppNeeds};
use citadel_workspace_types::app_policy::AppPolicy;
use citadel_workspace_types::apps::InstallScope;
use citadel_workspace_types::apps_install::AppInstall;
use citadel_workspace_types::apps_manifest::AppManifest;
use std::collections::BTreeSet;

/// `username` with the role they hold now. Whoever is not a member holds none.
pub(super) async fn person<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
) -> Result<Person, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let user = backend.get_user(username).await?;
    let ops = &kernel.domain_operations;
    let member = ops.is_member_of_domain(username, WORKSPACE_ROOT_ID).await?;
    let role = user.filter(|_| member);
    let role = role.and_then(|u| u.role_id_in(WORKSPACE_ROOT_ID).map(str::to_string));
    Ok(Person {
        username: username.to_string(),
        role,
    })
}

/// What `facts` hold of `usernames`, as the rules read people.
pub(super) fn people_in<'a>(
    facts: &GatheredFacts,
    usernames: impl IntoIterator<Item = &'a String>,
) -> Vec<Person> {
    let person = |username: &String| Person {
        username: username.clone(),
        role: facts.roles.get(username).cloned(),
    };
    usernames.into_iter().map(person).collect()
}

/// What the app in `manifest` asks for; None for a release that cannot be read.
pub(super) fn needs_in(manifest: &str) -> Option<(AppManifest, AppNeeds)> {
    let manifest = AppManifest::from_bytes(manifest.as_bytes()).ok()?;
    let needs = needs_of(&manifest).ok()?;
    Some((manifest, needs))
}

/// What `policy` leaves `username` of the release `manifest_sha256`.
pub(super) async fn release_reach<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    policy: &AppPolicy,
    manifest_sha256: &str,
    username: &str,
) -> Result<AppReach, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let release = backend.app_release(manifest_sha256).await?;
    let Some((_, needs)) = release.and_then(|r| needs_in(&r.manifest)) else {
        return Ok(AppReach::nothing());
    };
    let person = person(kernel, username).await?;
    Ok(AppReach::under(policy, &person, &needs))
}

/// What the rules leave `username` of the release `install` runs.
pub(super) async fn install_reach<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    install: &AppInstall,
    username: &str,
) -> Result<Option<AppReach>, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let Some(policy) = backend.app_policy().await? else {
        return Ok(None);
    };
    let reach = release_reach(kernel, &policy, &install.manifest_sha256, username).await?;
    Ok(Some(reach))
}

/// Whether the rules let `username` run the release `manifest_sha256`.
pub(super) async fn may_run_release<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    manifest_sha256: &str,
    username: &str,
) -> Result<bool, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let Some(policy) = backend.app_policy().await? else {
        return Ok(true);
    };
    let reach = release_reach(kernel, &policy, manifest_sha256, username).await?;
    Ok(reach.runs().is_ok())
}

/// Whether the rules let `username` run `install` at all.
pub(super) async fn may_run<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    install: &AppInstall,
    username: &str,
) -> Result<bool, NetworkError> {
    may_run_release(kernel, &install.manifest_sha256, username).await
}

/// What an install at `scope` by `installer` of the app in `manifest` may be granted: for
/// oneself what one is allowed, for others anything if the app runs for someone it reaches.
/// `facts` were gathered for everyone the scope can reach.
pub(super) async fn granting_reach<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    (scope, installer): (&InstallScope, &str),
    manifest: &AppManifest,
    facts: &GatheredFacts,
) -> Result<Option<AppReach>, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let Some(policy) = backend.app_policy().await? else {
        return Ok(None);
    };
    let Ok(needs) = needs_of(manifest) else {
        return Ok(Some(AppReach::nothing()));
    };
    if *scope == InstallScope::SelfOnly(installer.to_string()) {
        let person = person(kernel, installer).await?;
        return Ok(Some(AppReach::under(&policy, &person, &needs)));
    }
    let reached = facts.members.iter();
    let reached = reached.filter(|user| scope_reaches(scope, user, facts));
    let people = people_in(facts, reached);
    Ok(Some(AppReach::for_any(&policy, &people, &needs)))
}

/// `granting_reach` for `install`, about to run the release of `manifest`.
pub(super) async fn consenting_reach<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    install: &AppInstall,
    manifest: &AppManifest,
) -> Result<Option<AppReach>, NetworkError> {
    let mut needed = ViewsNeeded::default();
    needed.scope(&install.scope);
    let facts = gather(kernel, &members(kernel).await?, &needed).await?;
    let install = (&install.scope, install.installed_by.as_str());
    granting_reach(kernel, install, manifest, &facts).await
}

/// Every member as the rules read them, and which of them each of `installs` reaches.
pub(super) async fn everyone<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    installs: &[AppInstall],
) -> Result<(Vec<Person>, Vec<BTreeSet<String>>), NetworkError> {
    let mut needed = ViewsNeeded::default();
    for install in installs {
        needed.scope(&install.scope);
    }
    let all = members(kernel).await?;
    let facts = gather(kernel, &all, &needed).await?;
    let reached = |install: &AppInstall| {
        let reached = all
            .iter()
            .filter(|u| scope_reaches(&install.scope, u, &facts));
        reached.cloned().collect()
    };
    let reaches = installs.iter().map(reached).collect();
    Ok((people_in(&facts, &all), reaches))
}
