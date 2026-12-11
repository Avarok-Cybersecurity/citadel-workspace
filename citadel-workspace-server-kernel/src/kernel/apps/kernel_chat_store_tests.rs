//! A chat's Calendar beyond adding it: a write to the chat's store is announced to every member
//! of the chat by name, whether or not their page shows the chat, and whoever added it to the
//! chat, or an admin, may remove it; any other member may not.

use super::kernel_call_tests::set;
use super::kernel_chat_first_party_tests::{add, chat};
use super::kernel_provisioned_tests::provisioned;
use super::test_runtime::call;
use super::test_support::{ask, Kernel};
use crate::kernel::async_kernel::BroadcastAudience;
use citadel_app_sdk_types::calls::{KvBackend, StorageBackend};
use citadel_app_sdk_types::HostReply;
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::WorkspaceProtocolResponse;

async fn chat_install(kernel: &Kernel, members: &[&str]) -> String {
    match add(kernel, members[0], 1, chat(members)).await {
        AppsResponse::Installed { install } => install.id,
        other => panic!("added to the chat: {other:?}"),
    }
}

fn remove(id: &str) -> AppsRequest {
    AppsRequest::Uninstall {
        install_id: id.to_string(),
        purge_storage: false,
    }
}

#[tokio::test]
async fn a_write_to_a_chat_s_store_is_announced_to_each_member_by_name() {
    let (kernel, _) = provisioned().await;
    let id = chat_install(&kernel, &["alice", "bob"]).await;
    let mut rx = kernel.subscribe_broadcast();
    let wrote: HostReply<()> = call(
        &kernel,
        "bob",
        &id,
        &set(KvBackend::Scope, "cal/event/x", b"e"),
    )
    .await;
    assert_eq!(wrote, HostReply::Ok(()));
    let mut told: Vec<BroadcastAudience> = Vec::new();
    while let Ok(message) = rx.try_recv() {
        let WorkspaceProtocolResponse::Apps(AppsResponse::StorageChanged {
            install_id,
            backend,
            keys,
        }) = message.response
        else {
            continue;
        };
        assert_eq!(
            (install_id.as_str(), &backend, keys),
            (
                id.as_str(),
                &StorageBackend::Scope,
                vec!["cal/event/x".to_string()]
            )
        );
        told.push(message.audience);
    }
    told.sort_by_key(|a| format!("{a:?}"));
    assert_eq!(
        told,
        vec![
            BroadcastAudience::User("alice".into()),
            BroadcastAudience::User("bob".into())
        ]
    );
}

#[tokio::test]
async fn whoever_added_a_chat_s_calendar_may_remove_it_and_another_member_may_not() {
    let (kernel, _) = provisioned().await;
    let id = chat_install(&kernel, &["alice", "bob"]).await;
    assert_eq!(
        ask(&kernel, "bob", remove(&id)).await,
        AppsResponse::Refused(AppsRefusal::PermissionRequired(Permission::AppManage)),
        "bob is in the chat but did not add it"
    );
    let removed = ask(&kernel, "alice", remove(&id)).await;
    assert!(
        matches!(removed, AppsResponse::Uninstalled { .. }),
        "{removed:?}"
    );
}

#[tokio::test]
async fn an_admin_may_remove_a_chat_s_calendar_they_are_not_in() {
    let (kernel, _) = provisioned().await;
    let id = chat_install(&kernel, &["alice", "bob"]).await;
    let removed = ask(&kernel, "boss", remove(&id)).await;
    assert!(
        matches!(removed, AppsResponse::Uninstalled { .. }),
        "{removed:?}"
    );
}
