//! Who could answer an ask, and where a member may ask for an install.

use super::asks::*;
use super::facts::PermissionSnapshot;
use citadel_workspace_types::apps::{Capability, InstallScope, ScopeKind};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_manifest::CapabilityRequest;
use citadel_workspace_types::structs::Permission;

fn request(cap: Capability) -> CapabilityRequest {
    CapabilityRequest {
        cap,
        why: String::new(),
        optional: false,
        hosts: None,
        routes: None,
        targets: None,
        topics: None,
        servers: None,
    }
}

fn snap(held: &[Permission]) -> PermissionSnapshot {
    PermissionSnapshot::of(held.iter().copied())
}

const ALL_SCOPES: [ScopeKind; 6] = [
    ScopeKind::Workspace,
    ScopeKind::Node,
    ScopeKind::NodeTree,
    ScopeKind::SelfOnly,
    ScopeKind::GroupChat,
    ScopeKind::PeerChat,
];

fn approves(
    member: &str,
    scope: &InstallScope,
    root: &[Permission],
    authority: &[Permission],
) -> bool {
    let requests = [request(Capability::Ui), request(Capability::FilesWrite)];
    may_approve(&ApproverInput {
        member,
        scope,
        supported: &ALL_SCOPES,
        requests: &requests,
        first_party_key: false,
        at_root: &snap(root),
        at_authority: &snap(authority),
    })
}

const ADMIN: [Permission; 4] = [
    Permission::AppInstallScoped,
    Permission::UpdateNodeSettings,
    Permission::AppInstall,
    Permission::AppInstallAllowFiles,
];

#[test]
fn an_approver_holds_every_permission_installing_it_as_asked_takes() {
    let space = InstallScope::NodeTree("eng".into());
    assert!(approves("mara", &space, &ADMIN, &ADMIN));
    // No files permission on the space: could not grant what the app asks, so cannot answer.
    assert!(!approves("mara", &space, &ADMIN, &ADMIN[..3]));
    // No authority over the space's node.
    assert!(!approves(
        "mara",
        &space,
        &ADMIN,
        &[Permission::AppInstall, Permission::AppInstallAllowFiles]
    ));
    // Not allowed to install for others at all.
    assert!(!approves("mara", &space, &[Permission::AppInstall], &ADMIN));
}

#[test]
fn only_a_member_of_a_chat_can_approve_an_install_into_it() {
    let chat = InstallScope::GroupChat {
        group_id: "g1".into(),
        members: vec!["teo".into(), "mara".into()],
    };
    assert!(approves("mara", &chat, &ADMIN, &ADMIN));
    assert!(!approves("noor", &chat, &ADMIN, &ADMIN));
}

#[test]
fn a_member_asks_only_for_places_they_are_in() {
    assert_eq!(
        may_ask_for(&InstallScope::SelfOnly("teo".into()), "teo"),
        Ok(())
    );
    assert_eq!(
        may_ask_for(&InstallScope::SelfOnly("mara".into()), "teo"),
        Err(AppsRefusal::ScopeNotSupported)
    );
    assert_eq!(
        may_ask_for(
            &InstallScope::PeerChat {
                members: vec!["teo".into(), "jonas".into()]
            },
            "teo"
        ),
        Ok(())
    );
    assert_eq!(
        may_ask_for(
            &InstallScope::PeerChat {
                members: vec!["mara".into(), "jonas".into()]
            },
            "teo"
        ),
        Err(AppsRefusal::ScopeNotSupported)
    );
    assert_eq!(
        may_ask_for(&InstallScope::Users(vec!["teo".into()]), "teo"),
        Err(AppsRefusal::ScopeNotSupported)
    );
    assert_eq!(
        may_ask_for(&InstallScope::Node("a/b".into()), "teo"),
        Err(AppsRefusal::ScopeNotSupported)
    );
    assert_eq!(may_ask_for(&InstallScope::Workspace, "teo"), Ok(()));
}
