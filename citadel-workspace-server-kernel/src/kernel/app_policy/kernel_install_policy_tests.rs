//! Installing, updating and asking where the rules decide.

use super::test_policy::*;
use crate::kernel::apps::test_manifests::*;
use crate::kernel::apps::test_runtime::{ask_on, API_HOST};
use crate::kernel::apps::test_support::Kernel;
use crate::WORKSPACE_ROOT_ID;
use citadel_workspace_types::app_policy::PolicyEffect::{Allow, Block};
use citadel_workspace_types::app_policy::{PolicyEffect, PolicySubject::Everyone, SetupChoice};
use citadel_workspace_types::app_policy_answers::*;
use citadel_workspace_types::app_policy_protocol::*;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::{AppInstall, AppsRefusal};
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::structs::Permission;

const LEAST: [Capability; 2] = [Capability::Canvas, Capability::StorageUser];

async fn ready(choice: SetupChoice) -> Kernel {
    let kernel = workspace_serving(module()).await;
    set_up(&kernel, "boss", choice, false).await;
    kernel
}

async fn install_for(
    kernel: &Kernel,
    who: &str,
    scope: InstallScope,
    caps: &[Capability],
) -> AppsResponse {
    try_install(kernel, who, &route_spec(false), scope, caps).await
}

async fn members_may_not_install(kernel: &Kernel) {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let mut roles = backend.get_roles(WORKSPACE_ROOT_ID).await.unwrap();
    for role in roles.roles.iter_mut().filter(|r| r.id == "member") {
        role.permissions.remove(&Permission::AppInstall);
    }
    backend.save_roles(WORKSPACE_ROOT_ID, &roles).await.unwrap();
}

fn just(who: &str) -> InstallScope {
    InstallScope::SelfOnly(who.into())
}

/// alice's role holds no permission to install: the rules are what says yes, or no.
#[tokio::test]
async fn a_member_installs_for_themselves_what_the_rules_allow() {
    let kernel = ready(SetupChoice::MostApps).await;
    members_may_not_install(&kernel).await;
    let upload = upload(&kernel, "alice", &module()).await;
    assert!(
        matches!(upload, AppsResponse::ArtifactChunkStored { .. }),
        "{upload:?}"
    );
    let host = [&LEAST[..], &[Capability::NetHost]].concat();
    let answer = install_for(&kernel, "alice", just("alice"), &host).await;
    let refusal = AppsRefusal::CapabilityNotGrantable(Capability::NetHost);
    assert_eq!(refused(&answer), Some(&refusal), "off until it is allowed");
    assert!(installed(
        &install_for(&kernel, "alice", just("alice"), &LEAST).await
    ));

    let locked = ready(SetupChoice::LockedDown).await;
    members_may_not_install(&locked).await;
    let answer = install_for(&locked, "alice", just("alice"), &LEAST).await;
    assert_eq!(refused(&answer), Some(&AppsRefusal::Unavailable));
}

/// Installing for others takes what it took, and an app nobody it reaches may run is not given.
#[tokio::test]
async fn installing_for_others_takes_its_permission_and_someone_who_may_run_it() {
    let kernel = ready(SetupChoice::MostApps).await;
    for scope in [InstallScope::Workspace, just("bob")] {
        let answer = install_for(&kernel, "alice", scope, &LEAST).await;
        let needed = AppsRefusal::PermissionRequired(Permission::AppInstallScoped);
        assert_eq!(refused(&answer), Some(&needed));
    }
    let block = change(member("bob"), vec![rule(Block, &["storage.user"])]);
    edit(&kernel, "boss", block).await;
    let answer = install_for(&kernel, "boss", just("bob"), &LEAST).await;
    let refusal = AppsRefusal::CapabilityNotGrantable(Capability::StorageUser);
    assert_eq!(refused(&answer), Some(&refusal));
    assert!(installed(
        &install_for(&kernel, "boss", InstallScope::Workspace, &LEAST).await
    ));
}

fn pattern(effect: PolicyEffect, text: &str) -> PolicyChange {
    let selector = DraftSelector::Pattern {
        text: text.into(),
        standing: true,
    };
    change(Everyone, vec![EntryDraft { effect, selector }])
}

/// A standing rule reaches an app the server had not met, at the install itself, and shows it.
#[tokio::test]
async fn a_standing_rule_takes_in_an_app_when_it_is_first_met() {
    let kernel = ready(SetupChoice::MostApps).await;
    assert_eq!(
        saved(&edit(&kernel, "boss", pattern(Block, "net\\.host:.*")).await),
        Some(2)
    );
    assert!(installed(
        &install_for(&kernel, "boss", InstallScope::Workspace, &LEAST).await
    ));
    let backend = &kernel.domain_operations.backend_tx_manager;
    let policy = backend.app_policy().await.unwrap().unwrap();
    let host = format!("net.host:{API_HOST}:443");
    let taken = &policy.everyone.entries[0].grants;
    assert!(
        policy.revision == 3 && taken.contains(&grant(&host)),
        "{taken:?}"
    );
    let grew = backend.app_policy_change(3).await.unwrap().unwrap().cause;
    assert_eq!(grew, ChangeCause::Grew { app_id: APP.into() });

    let kernel = ready(SetupChoice::MostApps).await;
    edit(&kernel, "boss", pattern(Block, "app:com\\.acme\\..*")).await;
    let answer = install_for(&kernel, "boss", InstallScope::Workspace, &LEAST).await;
    assert_eq!(refused(&answer), Some(&AppsRefusal::Unavailable));
    assert_eq!(
        revision(&kernel).await,
        2,
        "what was not installed is not recorded"
    );
}

/// What an install was granted is a ceiling: allowing more later gives an install no more.
#[tokio::test]
async fn an_allowance_gives_an_install_nothing_it_was_not_granted() {
    let kernel = ready(SetupChoice::MostApps).await;
    let AppsResponse::Installed {
        install: AppInstall { id, .. },
    } = install_for(&kernel, "boss", InstallScope::Workspace, &LEAST).await
    else {
        panic!("not installed")
    };
    let allow = change(Everyone, vec![rule(Allow, &["net.host"])]);
    edit(&kernel, "boss", allow).await;
    let request = AppsRequest::HostNetGrant {
        install_id: id,
        tag: 1,
    };
    let answer = ask_on(&kernel, "alice", Some(1), request).await;
    assert!(
        matches!(answer, AppsResponse::HostNetGrant { grant: None, .. }),
        "{answer:?}"
    );
}
