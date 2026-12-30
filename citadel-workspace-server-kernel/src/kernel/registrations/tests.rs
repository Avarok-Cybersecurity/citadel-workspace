use super::test_support::{give_everything, mentions, PERSON};
use super::*;
use crate::kernel::apps::test_support::{workspace, Kernel};
use crate::kernel::secure_links::test_support::record as link;
use crate::WORKSPACE_ROOT_ID;
use citadel_workspace_types::roles::OWNER_ROLE_ID;
use citadel_workspace_types::secure_links::LinkGrant;
use citadel_workspace_types::structs::User;

const FIRST: &str = "2026-12-01T10:00:00.000000001+00:00";
const SECOND: &str = "2026-12-20T10:00:00.000000001+00:00";

fn since(at: &str) -> Option<String> {
    Some(at.to_string())
}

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

#[test]
fn records_follow_the_registration_they_were_made_under() {
    let recorded = |since: Option<&str>| RecordedRegistration {
        username: PERSON.into(),
        since: since.map(str::to_string),
    };
    let cases = [
        (None, Some(FIRST), Verdict::Record),
        (None, None, Verdict::Forget),
        (Some(Some(FIRST)), Some(FIRST), Verdict::Keep),
        (Some(Some(FIRST)), Some(SECOND), Verdict::Forget),
        (Some(Some(FIRST)), None, Verdict::Forget),
        (Some(None), None, Verdict::Keep),
        (Some(None), Some(SECOND), Verdict::Forget),
    ];
    for (before, now, expected) in cases {
        let before = before.map(recorded);
        assert_eq!(
            verdict(before.as_ref(), now),
            expected,
            "{before:?} {now:?}"
        );
    }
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
        settle_as(&kernel, PERSON, since(FIRST)).await.unwrap();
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
    settle_as(&kernel, "boss", since(FIRST)).await.unwrap();
    settle_as(&kernel, "boss", since(FIRST)).await.unwrap();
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
    settle_as(&kernel, PERSON, since(FIRST)).await.unwrap();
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
    settle_as(&kernel, PERSON, since(SECOND)).await.unwrap();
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
async fn what_was_left_undone_is_done_the_next_time() {
    let mut kernel = workspace().await;
    settle_as(&kernel, PERSON, since(FIRST)).await.unwrap();
    give_everything(&mut kernel).await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let key = format!("citadel_workspace.wake.prefs.{PERSON}");
    backend.fail_deletes_of(&key);
    assert!(settle_as(&kernel, PERSON, None).await.is_err());
    // Found by the next start, and refused to a connection until it is done.
    assert!(user(&kernel, PERSON).await.is_some());
    assert!(settle_as(&kernel, PERSON, since(SECOND)).await.is_err());
    backend.clear_delete_fault(&key);
    settle_as(&kernel, PERSON, since(SECOND)).await.unwrap();
    assert_eq!(mentions(&kernel), Vec::<String>::new());
}

#[tokio::test]
async fn a_ban_outlasts_the_registration() {
    let kernel = workspace().await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let mut member = user(&kernel, PERSON).await.unwrap();
    member.banned = true;
    backend.insert_user(PERSON.into(), member).await.unwrap();
    settle_as(&kernel, PERSON, None).await.unwrap();
    settle_as(&kernel, PERSON, since(SECOND)).await.unwrap();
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
        settle_as(&kernel, PERSON, None).await.unwrap();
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
    assert!(!sent_since(at - 1, FIRST).unwrap());
    assert!(sent_since(at, FIRST).unwrap());
    assert!(sent_since(at, "yesterday").is_err());
}
