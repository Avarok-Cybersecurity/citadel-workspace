//! Any member of a chat may add a first-party app to it on their own (`rules::chat_first_party`):
//! here a Member, who holds no install permission, adds the Calendar to a chat with bob, and both
//! share its store and its topic. A third-party app, or a chat the installer is not in, is refused.

use super::kernel_call_tests::{get, set, value};
use super::kernel_provisioned_tests::{calendar, provisioned, topic, CALENDAR};
use super::test_manifests::{publisher, upload, wasm};
use super::test_runtime::{call, call_raw};
use super::test_support::{ask, Kernel};
use citadel_app_sdk_types::calls::KvBackend;
use citadel_app_sdk_types::HostReply;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_protocol::{AppsRequest, ListingOffer};
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::structs::Permission;

pub(crate) fn chat(members: &[&str]) -> InstallScope {
    InstallScope::PeerChat {
        members: members.iter().map(|m| m.to_string()).collect(),
    }
}

/// What the chat's Calendar is granted: everything it does not mark optional, and its chat store.
fn granted() -> Vec<Capability> {
    use Capability::*;
    vec![
        StorageUser,
        StorageScope,
        StorageNode,
        StorageNodeAuthored,
        NodesRead,
        MembersList,
        Notifications,
        IhttpServe,
        IhttpCall,
        GroupTopicSubscribe,
        GroupTopicPublish,
    ]
}

/// `who` adds the Calendar release signed by `seed`'s key to `scope`.
pub(crate) async fn add(kernel: &Kernel, who: &str, seed: u8, scope: InstallScope) -> AppsResponse {
    let (key, module) = (publisher(seed), wasm(5, 4096));
    // Only the first-party key may use the glue ABI; any other release declares the app ABI.
    let sdk = (seed != 1)
        .then(|| serde_json::json!({ "abi": "citadel-app-abi-1", "min": "1.0.0", "max": "1.x" }));
    let (manifest_bytes, signature) = calendar(&key, "0.1.0", &module, sdk);
    upload(kernel, who, &module).await;
    let request = AppsRequest::Install {
        app_id: CALENDAR.into(),
        version: "0.1.0".into(),
        listing: ListingOffer::Signed {
            manifest_bytes,
            signature,
        },
        scope,
        granted: granted(),
        pinned_publisher_key: key.public_key_hex(),
        inject_requirement: false,
        surfaces: None,
    };
    ask(kernel, who, request).await
}

#[tokio::test]
async fn a_member_adds_the_first_party_calendar_to_a_chat_and_both_share_it() {
    let (kernel, _) = provisioned().await;
    let id = match add(&kernel, "alice", 1, chat(&["alice", "bob"])).await {
        AppsResponse::Installed { install } => install.id,
        other => panic!("a Member adds it to her own chat: {other:?}"),
    };
    let wrote: HostReply<()> = call(
        &kernel,
        "bob",
        &id,
        &set(KvBackend::Scope, "cal/event/x", b"e"),
    )
    .await;
    assert_eq!(wrote, HostReply::Ok(()), "bob writes the chat's events");
    let read = call(&kernel, "alice", &id, &get(KvBackend::Scope, "cal/event/x")).await;
    assert_eq!(
        value(read),
        Some(b"e".to_vec()),
        "alice reads what bob wrote"
    );
    for who in ["alice", "bob"] {
        let answer = topic(&kernel, who, &id).await;
        assert!(
            matches!(answer, AppsResponse::TopicGroup { .. }),
            "{who}: {answer:?}"
        );
    }
    let outside = call_raw(&kernel, "carol", &id, &get(KvBackend::Scope, "cal/event/x")).await;
    assert_eq!(outside, AppsResponse::Refused(AppsRefusal::Unavailable));
}

#[tokio::test]
async fn a_member_cannot_add_an_app_that_is_not_the_recorded_first_party_release() {
    let (kernel, _) = provisioned().await;
    let answer = add(&kernel, "alice", 2, chat(&["alice", "bob"])).await;
    assert_eq!(
        answer,
        AppsResponse::Refused(AppsRefusal::PermissionRequired(
            Permission::AppInstallScoped
        ))
    );
}

#[tokio::test]
async fn a_member_cannot_add_the_calendar_to_a_chat_they_are_not_in() {
    let (kernel, _) = provisioned().await;
    let answer = add(&kernel, "alice", 1, chat(&["bob", "carol"])).await;
    assert_eq!(
        answer,
        AppsResponse::Refused(AppsRefusal::ScopeNotSupported)
    );
}
