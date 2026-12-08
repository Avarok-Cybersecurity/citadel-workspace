//! A group chat's Calendar follows the group: someone who joins reaches it, someone who leaves no
//! longer does, the store stays the group's own throughout, and the other members are told to
//! read their installs again. The kernel cannot check a claim about the group, so only the
//! installer or an apps manager may add anyone or remove someone else; a member may only leave.
//! An installer who leaves hands the install to the earliest-joined member left. A joiner must be
//! someone the app may reach, and the last member cannot be taken out (they remove it instead).

use super::kernel_call_tests::{get, set, value};
use super::kernel_chat_first_party_tests::add;
use super::kernel_provisioned_tests::provisioned;
use super::test_runtime::{call, call_raw};
use super::test_support::{ask, Kernel};
use citadel_app_sdk_types::calls::KvBackend;
use citadel_app_sdk_types::HostReply;
use citadel_workspace_types::apps::InstallScope;
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::WorkspaceProtocolResponse;

const GROUP: &str = "g-design";

async fn group_install(kernel: &Kernel, members: &[&str]) -> String {
    let scope = InstallScope::GroupChat {
        group_id: GROUP.to_string(),
        members: members.iter().map(|m| m.to_string()).collect(),
    };
    match add(kernel, members[0], 1, scope).await {
        AppsResponse::Installed { install } => install.id,
        other => panic!("added to the group: {other:?}"),
    }
}

fn set_member(username: &str, member: bool) -> AppsRequest {
    AppsRequest::SetGroupChatMember {
        group_id: GROUP.to_string(),
        username: username.to_string(),
        member,
    }
}

fn changed(group_id: &str, username: &str, member: bool, ids: &[&str]) -> AppsResponse {
    AppsResponse::GroupChatMemberSet {
        group_id: group_id.to_string(),
        username: username.to_string(),
        member,
        install_ids: ids.iter().map(|i| i.to_string()).collect(),
    }
}

async fn reads(kernel: &Kernel, who: &str, id: &str) -> bool {
    call_raw(kernel, who, id, &get(KvBackend::Scope, "cal/event/x")).await
        != AppsResponse::Refused(AppsRefusal::Unavailable)
}

#[tokio::test]
async fn whoever_joins_the_group_reaches_its_calendar_and_whoever_leaves_does_not() {
    let (kernel, _) = provisioned().await;
    let id = group_install(&kernel, &["alice", "bob"]).await;
    let wrote: HostReply<()> = call(
        &kernel,
        "bob",
        &id,
        &set(KvBackend::Scope, "cal/event/x", b"e"),
    )
    .await;
    assert_eq!(wrote, HostReply::Ok(()));
    assert!(
        !reads(&kernel, "ed", &id).await,
        "ed is not in the group yet"
    );

    let mut rx = kernel.subscribe_broadcast();
    assert_eq!(
        ask(&kernel, "alice", set_member("ed", true)).await,
        changed(GROUP, "ed", true, &[&id])
    );
    let read = call(&kernel, "ed", &id, &get(KvBackend::Scope, "cal/event/x")).await;
    assert_eq!(
        value(read),
        Some(b"e".to_vec()),
        "ed joined, and reads what the group had before"
    );
    let mut told = false;
    while let Ok(message) = rx.try_recv() {
        told |= matches!(
            message.response,
            WorkspaceProtocolResponse::Apps(AppsResponse::InstallsChanged)
        );
    }
    assert!(told, "the others read their installs again");

    assert_eq!(
        ask(&kernel, "alice", set_member("bob", false)).await,
        changed(GROUP, "bob", false, &[&id])
    );
    assert!(
        !reads(&kernel, "bob", &id).await,
        "bob left the group, and its calendar with it"
    );
    assert_eq!(
        ask(&kernel, "alice", set_member("bob", false)).await,
        changed(GROUP, "bob", false, &[]),
        "already out: nothing changes"
    );
}

const NOT_YOURS: AppsResponse = AppsResponse::Refused(AppsRefusal::PermissionRequired(
    citadel_workspace_types::structs::Permission::AppManage,
));

#[tokio::test]
async fn someone_outside_the_group_cannot_add_themselves() {
    let (kernel, _) = provisioned().await;
    let id = group_install(&kernel, &["alice", "bob"]).await;
    assert_eq!(
        ask(&kernel, "ed", set_member("ed", true)).await,
        AppsResponse::Refused(AppsRefusal::Unavailable),
        "ed is not in the group"
    );
    assert!(!reads(&kernel, "ed", &id).await);
}

#[tokio::test]
async fn a_member_who_did_not_add_it_cannot_add_anyone() {
    let (kernel, _) = provisioned().await;
    let id = group_install(&kernel, &["alice", "bob"]).await;
    assert_eq!(ask(&kernel, "bob", set_member("ed", true)).await, NOT_YOURS);
    assert!(!reads(&kernel, "ed", &id).await, "bob could not let ed in");
}

#[tokio::test]
async fn a_member_who_did_not_add_it_cannot_remove_another_only_themselves() {
    let (kernel, _) = provisioned().await;
    let id = group_install(&kernel, &["alice", "bob", "ed"]).await;
    assert_eq!(
        ask(&kernel, "bob", set_member("ed", false)).await,
        NOT_YOURS
    );
    assert!(reads(&kernel, "ed", &id).await, "bob could not lock ed out");
    assert_eq!(
        ask(&kernel, "bob", set_member("bob", false)).await,
        changed(GROUP, "bob", false, &[&id])
    );
    assert!(!reads(&kernel, "bob", &id).await);
}

#[tokio::test]
async fn an_apps_manager_may_add_someone_to_a_group_they_are_not_in() {
    let (kernel, _) = provisioned().await;
    let id = group_install(&kernel, &["alice", "bob"]).await;
    assert_eq!(
        ask(&kernel, "boss", set_member("ed", true)).await,
        changed(GROUP, "ed", true, &[&id])
    );
    assert!(reads(&kernel, "ed", &id).await);
}

#[tokio::test]
async fn an_installer_who_leaves_hands_the_install_to_the_earliest_joined_member_left() {
    let (kernel, _) = provisioned().await;
    let id = group_install(&kernel, &["alice", "bob"]).await;
    assert_eq!(
        ask(&kernel, "alice", set_member("ed", true)).await,
        changed(GROUP, "ed", true, &[&id])
    );
    assert_eq!(
        ask(&kernel, "alice", set_member("alice", false)).await,
        changed(GROUP, "alice", false, &[&id])
    );
    assert!(!reads(&kernel, "alice", &id).await, "alice left");
    assert_eq!(
        ask(&kernel, "ed", set_member("bob", false)).await,
        NOT_YOURS,
        "ed joined after bob"
    );
    assert_eq!(
        ask(&kernel, "bob", set_member("ed", false)).await,
        changed(GROUP, "ed", false, &[&id]),
        "bob holds it now"
    );
    let removed = ask(
        &kernel,
        "bob",
        AppsRequest::Uninstall {
            install_id: id.clone(),
            purge_storage: false,
        },
    )
    .await;
    assert!(
        matches!(removed, AppsResponse::Uninstalled { .. }),
        "bob may remove it as its installer: {removed:?}"
    );
}

#[tokio::test]
async fn a_joiner_the_app_may_not_reach_is_refused_and_the_last_member_stays() {
    let (kernel, _) = provisioned().await;
    let id = group_install(&kernel, &["alice", "bob"]).await;
    assert_eq!(
        ask(&kernel, "alice", set_member("mallory", true)).await,
        AppsResponse::Refused(AppsRefusal::ScopeOutsideAudience),
        "not in the workspace"
    );
    assert_eq!(
        ask(&kernel, "bob", set_member("bob", false)).await,
        changed(GROUP, "bob", false, &[&id])
    );
    assert_eq!(
        ask(&kernel, "alice", set_member("alice", false)).await,
        AppsResponse::Refused(AppsRefusal::Policy),
        "the last member removes the Calendar instead"
    );
    assert!(reads(&kernel, "alice", &id).await);
}
