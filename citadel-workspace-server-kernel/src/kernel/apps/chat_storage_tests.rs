//! A chat's shared store through the kernel: everyone in the chat writes and reads it, as they
//! talk in it, and nobody outside the chat reaches it: to them the install is not there.

use super::kernel_call_tests::{get, set, value};
use super::test_manifests::*;
use super::test_runtime::*;
use citadel_app_sdk_types::calls::KvBackend;
use citadel_app_sdk_types::HostReply;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_responses::AppsResponse;

fn design_chat() -> InstallScope {
    InstallScope::GroupChat {
        group_id: "g-design".into(),
        members: vec!["boss".into(), "alice".into()],
    }
}

#[tokio::test]
async fn a_member_of_the_chat_writes_its_store_and_the_others_read_it() {
    let kernel = workspace_serving(wasm(1, 4096)).await;
    let id = install(&kernel, "boss", design_chat(), &[Capability::StorageScope]).await;
    let alice: HostReply<()> = call(&kernel, "alice", &id, &set(KvBackend::Scope, "k", b"a")).await;
    assert_eq!(alice, HostReply::Ok(()));
    let boss = call(&kernel, "boss", &id, &get(KvBackend::Scope, "k")).await;
    assert_eq!(value(boss), Some(b"a".to_vec()));
}

#[tokio::test]
async fn nobody_outside_the_chat_reads_or_writes_its_store() {
    let kernel = workspace_serving(wasm(1, 4096)).await;
    let id = install(&kernel, "boss", design_chat(), &[Capability::StorageScope]).await;
    let outside = |response: AppsResponse| {
        matches!(response, AppsResponse::Refused(AppsRefusal::Unavailable))
    };
    let write = call_raw(&kernel, "bob", &id, &set(KvBackend::Scope, "k", b"b")).await;
    assert!(outside(write));
    let read = call_raw(&kernel, "bob", &id, &get(KvBackend::Scope, "k")).await;
    assert!(outside(read));
}

#[tokio::test]
async fn a_peer_chat_s_store_is_written_by_either_of_its_two() {
    let kernel = workspace_serving(wasm(1, 4096)).await;
    let scope = InstallScope::PeerChat {
        members: vec!["boss".into(), "alice".into()],
    };
    let id = install(&kernel, "boss", scope, &[Capability::StorageScope]).await;
    let alice: HostReply<()> = call(&kernel, "alice", &id, &set(KvBackend::Scope, "k", b"a")).await;
    assert_eq!(alice, HostReply::Ok(()));
}
