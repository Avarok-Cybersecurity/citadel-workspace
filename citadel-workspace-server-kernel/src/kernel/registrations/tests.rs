use super::test_support::{give_everything, mentions, PERSON};
use super::verdict::When::{Served, Start};
use super::*;
use crate::kernel::apps::test_support::{workspace, Kernel};
use crate::kernel::secure_links::test_support::record as link;
use crate::WORKSPACE_ROOT_ID;
use citadel_workspace_types::roles::OWNER_ROLE_ID;
use citadel_workspace_types::secure_links::LinkGrant;
use citadel_workspace_types::structs::User;

const FIRST: &str = "2026-12-01T10:00:00.000000001+00:00";
const SECOND: &str = "2026-12-20T10:00:00.000000001+00:00";
/// 2026-12-10, between the two.
const T0: u64 = 1_796_896_800_000;

async fn user(kernel: &Kernel, id: &str) -> Option<User> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    backend.get_user(id).await.unwrap()
}

fn owner(id: &str) -> User {
    let role = (WORKSPACE_ROOT_ID.to_string(), OWNER_ROLE_ID.to_string());
    User {
        workspace_roles: std::iter::once(role).collect(),
        ..User::new(id.to_string(), id.to_string())
    }
}

/// Look at `id`'s account, found registered `at`, with the clock at `T0`.
async fn look(kernel: &Kernel, id: &str, at: Option<&str>, when: When) {
    settle_as(kernel, id, at.map(str::to_string), when, T0)
        .await
        .unwrap();
}

async fn deregister(kernel: &Kernel, id: &str, now: Option<&str>) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let recorded = backend.recorded_registration(username_to_cid(id)).await?;
    deregistered_as(kernel, recorded.unwrap(), now.map(str::to_string)).await
}

#[tokio::test]
async fn a_member_stored_before_registrations_were_recorded_keeps_everything() {
    let mut kernel = workspace().await;
    give_everything(&mut kernel).await;
    let stored = || -> std::collections::BTreeMap<String, Vec<u8>> {
        let entries = kernel.domain_operations.backend_tx_manager.stored_entries();
        entries.into_iter().collect()
    };
    let before = stored();
    for _ in 0..2 {
        look(&kernel, PERSON, Some(FIRST), Served).await;
    }
    let mut after = stored();
    after.retain(|key, _| !key.contains(".registration."));
    assert_eq!(after, before);
}

#[tokio::test]
async fn the_only_owner_stays_the_owner() {
    let kernel = workspace().await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let boss = owner("boss");
    backend.insert_user("boss".into(), boss).await.unwrap();
    let mut root = backend
        .get_workspace(WORKSPACE_ROOT_ID)
        .await
        .unwrap()
        .unwrap();
    root.owner_id = "boss".into();
    backend
        .insert_workspace(WORKSPACE_ROOT_ID.into(), root)
        .await
        .unwrap();
    look(&kernel, "boss", Some(FIRST), Served).await;
    look(&kernel, "boss", Some(FIRST), Served).await;
    let boss = user(&kernel, "boss").await.unwrap();
    assert_eq!(boss.role_id_in(WORKSPACE_ROOT_ID), Some(OWNER_ROLE_ID));
    let root = backend
        .get_workspace(WORKSPACE_ROOT_ID)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(root.owner_id, "boss");
}

#[tokio::test]
async fn a_new_registration_starts_with_nothing_kept_by_name() {
    let mut kernel = workspace().await;
    look(&kernel, PERSON, Some(FIRST), Served).await;
    give_everything(&mut kernel).await;
    // Every kind of record is there to begin with, or this test would pass without it.
    let before = mentions(&kernel);
    for part in [
        ".user.",
        ".node",
        "links.by_digest",
        "links.index",
        "oauth.grants",
        "wake.prefs",
        "consent",
        "chat_attachments.",
        "apps.install.",
        "apps.reviews",
        ".workspace.",
    ] {
        assert!(
            before.iter().any(|key| key.contains(part)),
            "{part}: {before:?}"
        );
    }
    look(&kernel, PERSON, Some(SECOND), Served).await;
    assert_eq!(mentions(&kernel), Vec::<String>::new());
    assert!(user(&kernel, PERSON).await.is_none());

    // What was others' as well is still theirs.
    let backend = &kernel.domain_operations.backend_tx_manager;
    let digest = link("bob", 1, 0).digest;
    let kept = backend.link_by_digest(&digest).await.unwrap().unwrap();
    assert_eq!(kept.grants, [LinkGrant::Members(vec!["alice".into()])]);
    assert_eq!(backend.link_index("bob").await.unwrap().len(), 1);
    assert_eq!(
        backend.app_reviews("com.acme.kanban").await.unwrap().len(),
        1
    );
    assert_eq!(
        backend.get_node("room").await.unwrap().unwrap().members,
        ["bob"]
    );
    let installs = backend.all_app_installs().await.unwrap();
    assert_eq!(installs.len(), 1);
    assert_eq!(installs[0].installed_by, "");
}

#[tokio::test]
async fn a_deregistration_that_stopped_halfway_is_finished_by_the_next_start() {
    let mut kernel = workspace().await;
    look(&kernel, PERSON, Some(FIRST), Served).await;
    give_everything(&mut kernel).await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let key = format!("citadel_workspace.wake.prefs.{PERSON}");
    backend.fail_deletes_of(&key);
    assert!(deregister(&kernel, PERSON, None).await.is_err());
    assert!(user(&kernel, PERSON).await.is_some());
    assert!(!stands(&kernel, PERSON).await.unwrap());
    backend.clear_delete_fault(&key);
    look(&kernel, PERSON, None, Start).await;
    assert_eq!(mentions(&kernel), Vec::<String>::new());
}

#[tokio::test]
async fn a_connection_waits_until_nothing_is_left_of_the_earlier_registration() {
    let mut kernel = workspace().await;
    look(&kernel, PERSON, Some(FIRST), Served).await;
    give_everything(&mut kernel).await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let key = format!("citadel_workspace.wake.prefs.{PERSON}");
    let connects = || settle_as(&kernel, PERSON, Some(SECOND.into()), Served, T0);
    backend.fail_deletes_of(&key);
    assert!(connects().await.is_err());
    backend.clear_delete_fault(&key);
    connects().await.unwrap();
    assert_eq!(mentions(&kernel), Vec::<String>::new());
}

#[tokio::test]
async fn a_name_taken_again_before_the_event_is_heard_keeps_its_new_records() {
    let kernel = workspace().await;
    look(&kernel, PERSON, Some(SECOND), Served).await;
    deregister(&kernel, PERSON, Some(SECOND)).await.unwrap();
    assert!(user(&kernel, PERSON).await.is_some());
    assert!(stands(&kernel, PERSON).await.unwrap());
}

#[tokio::test]
async fn a_ban_outlasts_the_registration() {
    let kernel = workspace().await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let mut member = user(&kernel, PERSON).await.unwrap();
    member.banned = true;
    backend.insert_user(PERSON.into(), member).await.unwrap();
    look(&kernel, PERSON, Some(FIRST), Served).await;
    deregister(&kernel, PERSON, None).await.unwrap();
    look(&kernel, PERSON, Some(SECOND), Served).await;
    let member = user(&kernel, PERSON).await.unwrap();
    assert!(member.is_banned() && member.workspace_roles.is_empty());
}

#[tokio::test]
async fn a_workspace_passes_to_another_owner_or_to_nobody() {
    for (second, expected) in [(true, "mgr"), (false, "")] {
        let kernel = workspace().await;
        let backend = &kernel.domain_operations.backend_tx_manager;
        if second {
            backend
                .insert_user("mgr".into(), owner("mgr"))
                .await
                .unwrap();
        }
        let mut root = backend
            .get_workspace(WORKSPACE_ROOT_ID)
            .await
            .unwrap()
            .unwrap();
        root.owner_id = PERSON.into();
        backend
            .insert_workspace(WORKSPACE_ROOT_ID.into(), root)
            .await
            .unwrap();
        look(&kernel, PERSON, Some(FIRST), Served).await;
        deregister(&kernel, PERSON, None).await.unwrap();
        let root = backend
            .get_workspace(WORKSPACE_ROOT_ID)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(root.owner_id, expected);
        assert!(!root.members.contains(&PERSON.to_string()));
    }
}

#[test]
fn a_message_is_of_the_registration_it_was_sent_under() {
    let at = 1_796_119_200_000; // FIRST, in ms
    assert!(!registered_by(at - 1, FIRST).unwrap());
    assert!(registered_by(at, FIRST).unwrap());
    assert!(registered_by(at, "yesterday").is_err());
}
