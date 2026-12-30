//! What an earlier registration allowed and was allowed in apps: the rules about it go with it,
//! and an app it installed does nothing in its name while the account is missing.

use super::verdict::When::{Served, Start};
use super::*;
use crate::kernel::app_policy::test_policy::{change, edit, member, rule, saved, set_up, with_app};
use crate::kernel::apps::kernel_call_tests::{get, set, value};
use crate::kernel::apps::test_manifests::{wasm, workspace_serving};
use crate::kernel::apps::test_runtime::{call, install};
use citadel_app_sdk_types::calls::{KvBackend, KvValue};
use citadel_app_sdk_types::HostReply;
use citadel_workspace_types::app_policy::{PolicyEffect, SetupChoice};
use citadel_workspace_types::apps::{Capability, InstallScope};

const FIRST: &str = "2026-12-01T10:00:00+00:00";
const SECOND: &str = "2026-12-20T10:00:00+00:00";
/// 2026-12-10T10:00:00Z, between the two.
const T: u64 = 1_796_896_800_000;

#[tokio::test]
async fn rules_about_a_person_are_about_one_registration() {
    let (kernel, _) = with_app(false).await;
    set_up(&kernel, "boss", SetupChoice::LockedDown, false).await;
    let app = &["app:com.acme.kanban"];
    let rules = change(member("alice"), vec![rule(PolicyEffect::Block, app)]);
    assert_eq!(saved(&edit(&kernel, "boss", rules).await), Some(2));
    for (since, when, ruled) in [
        (Some(FIRST), Served, true),
        (None, Start, true),
        (Some(SECOND), Served, false),
    ] {
        let look = settle_as(&kernel, "alice", since.map(str::to_string), when, T);
        look.await.unwrap();
        let backend = &kernel.domain_operations.backend_tx_manager;
        let policy = backend.app_policy().await.unwrap().unwrap();
        assert_eq!(policy.members.contains_key("alice"), ruled, "{since:?}");
    }
}

#[tokio::test]
async fn an_app_does_nothing_in_the_name_of_a_missing_installer() {
    let kernel = workspace_serving(wasm(1, 4096)).await;
    let scope = InstallScope::Workspace;
    let id = install(&kernel, "boss", scope, &[Capability::StorageScope]).await;
    let write = set(KvBackend::Scope, "k", b"a");
    let done: HostReply<()> = call(&kernel, "boss", &id, &write).await;
    assert_eq!(done, HostReply::Ok(()));

    let read = get(KvBackend::Scope, "k");
    settle_as(&kernel, "boss", None, Start, T).await.unwrap();
    let refused: HostReply<KvValue> = call(&kernel, "alice", &id, &read).await;
    assert!(!matches!(refused, HostReply::Ok(_)), "{refused:?}");

    let found = settle_as(&kernel, "boss", Some(FIRST.into()), Start, T);
    found.await.unwrap();
    let read = call(&kernel, "alice", &id, &read).await;
    assert_eq!(value(read), Some(b"a".to_vec()));
}
