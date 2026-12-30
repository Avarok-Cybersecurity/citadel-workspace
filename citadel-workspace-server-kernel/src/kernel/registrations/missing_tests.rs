//! An account that is not found removes nothing: only whoever holds the name next can show that
//! it was another registration.

use super::test_support::{give_everything, mentions, PERSON};
use super::verdict::When::{self, Served, Start};
use super::*;
use crate::kernel::apps::test_support::{workspace, Kernel};
use crate::kernel::external_apps::facts::member_facts;
use crate::WORKSPACE_ROOT_ID;
use citadel_workspace_types::roles::OWNER_ROLE_ID;
use std::collections::BTreeMap;

const BEFORE: &str = "2026-12-01T10:00:00+00:00";
const AFTER: &str = "2026-12-20T10:00:00+00:00";
/// 2026-12-10T10:00:00Z, between the two.
const T: u64 = 1_796_896_800_000;
const DAY: u64 = 86_400_000;

fn stored(kernel: &Kernel) -> BTreeMap<String, Vec<u8>> {
    let entries = kernel.domain_operations.backend_tx_manager.stored_entries();
    let kept = entries.into_iter();
    kept.filter(|(key, _)| !key.contains(".registration."))
        .collect()
}

/// Look at everyone's account, found registered `at`, with the clock at `now`.
async fn look_at_all(kernel: &Kernel, at: Option<&str>, when: When, now: u64) {
    for person in people_kept(kernel).await.unwrap() {
        settle_as(kernel, &person, at.map(str::to_string), when, now)
            .await
            .unwrap();
    }
}

#[test]
fn what_a_look_at_the_account_means() {
    let since = |at: &str| Some(RegistrationState::Since(at.into()));
    let missing = || Some(RegistrationState::MissingAt { at_ms: T });
    let deregistered = |since: Option<&str>| {
        Some(RegistrationState::Deregistered {
            since: since.map(str::to_string),
        })
    };
    use Verdict::*;
    for (recorded, now, at_start, served) in [
        (None, None, Note, Note),
        (None, Some(BEFORE), Record, Record),
        (since(BEFORE), Some(BEFORE), Keep, Keep),
        (since(BEFORE), None, Keep, Keep),
        (since(BEFORE), Some(AFTER), Keep, Forget),
        (missing(), None, Keep, Keep),
        (missing(), Some(BEFORE), Record, Record),
        (missing(), Some(AFTER), Keep, Forget),
        (deregistered(Some(BEFORE)), None, Forget, Forget),
        (deregistered(Some(BEFORE)), Some(AFTER), Forget, Forget),
        (deregistered(Some(BEFORE)), Some(BEFORE), Record, Record),
        (deregistered(None), None, Forget, Forget),
    ] {
        for (when, expected) in [(Start, at_start), (Served, served)] {
            let verdict = verdict(recorded.as_ref(), now, when).unwrap();
            assert_eq!(verdict, expected, "{recorded:?} {now:?} {when:?}");
        }
        let acts = now.is_some() && served != Forget;
        let theirs = theirs(recorded.as_ref(), now).unwrap();
        assert_eq!(theirs, acts, "{recorded:?} {now:?}");
    }
}

/// Before anything was recorded, and after it was.
#[tokio::test]
async fn a_start_that_finds_no_account_at_all_loses_nobody_anything() {
    for recorded_before in [false, true] {
        let mut kernel = workspace().await;
        give_everything(&mut kernel).await;
        let before = stored(&kernel);
        if recorded_before {
            look_at_all(&kernel, Some(BEFORE), Start, T - DAY).await;
        }
        look_at_all(&kernel, None, Start, T).await;
        look_at_all(&kernel, None, Start, T + DAY).await;
        assert_eq!(stored(&kernel), before);
        look_at_all(&kernel, Some(BEFORE), Start, T + 2 * DAY).await;
        look_at_all(&kernel, Some(BEFORE), Served, T + 2 * DAY).await;
        assert_eq!(stored(&kernel), before);
        assert!(stands(&kernel, PERSON).await.unwrap());
    }
}

/// The time noted is the first, so the account may be registered any time later.
#[tokio::test]
async fn a_name_that_was_free_at_the_first_start_begins_as_a_new_member() {
    let mut kernel = workspace().await;
    give_everything(&mut kernel).await;
    look_at_all(&kernel, None, Start, T).await;
    look_at_all(&kernel, None, Start, T + 30 * DAY).await;
    let connects = settle_as(&kernel, PERSON, Some(AFTER.into()), Served, T + 31 * DAY);
    connects.await.unwrap();
    assert_eq!(mentions(&kernel), Vec::<String>::new());
}

/// The clock went back between the first start and the registration, so the new account looks
/// older than the note. In doubt nothing is removed. Once recorded, only equality counts and the
/// clock no longer matters.
#[tokio::test]
async fn a_clock_set_back_removes_nothing_and_recorded_accounts_do_not_depend_on_it() {
    let mut kernel = workspace().await;
    give_everything(&mut kernel).await;
    let before = stored(&kernel);
    look_at_all(&kernel, None, Start, T).await;
    look_at_all(&kernel, None, Start, T - 20 * DAY).await;
    look_at_all(&kernel, Some(BEFORE), Served, T - 19 * DAY).await;
    assert_eq!(stored(&kernel), before);

    let earlier = "2026-11-01T10:00:00+00:00";
    let connects = settle_as(&kernel, PERSON, Some(earlier.into()), Served, T - 40 * DAY);
    connects.await.unwrap();
    assert_eq!(mentions(&kernel), Vec::<String>::new());
}

#[tokio::test]
async fn a_missing_account_acts_nowhere_without_a_session() {
    let kernel = workspace().await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let mut mgr = backend.get_user("mgr").await.unwrap().unwrap();
    mgr.workspace_roles = [(WORKSPACE_ROOT_ID.to_string(), OWNER_ROLE_ID.to_string())].into();
    backend.insert_user("mgr".into(), mgr).await.unwrap();
    let root = backend.get_workspace(WORKSPACE_ROOT_ID).await.unwrap();
    let mut root = root.unwrap();
    root.owner_id = PERSON.into();
    let save = backend.insert_workspace(WORKSPACE_ROOT_ID.into(), root);
    save.await.unwrap();

    assert!(member_facts(&kernel, "mgr").await.unwrap().live);
    settle_as(&kernel, "mgr", None, Start, T).await.unwrap();
    assert!(!member_facts(&kernel, "mgr").await.unwrap().live);

    let state = RegistrationState::Since(BEFORE.into());
    record(&kernel, PERSON, state).await.unwrap();
    let recorded = backend.recorded_registration(username_to_cid(PERSON));
    let recorded = recorded.await.unwrap().unwrap();
    deregistered_as(&kernel, recorded, None).await.unwrap();
    let root = backend.get_workspace(WORKSPACE_ROOT_ID).await.unwrap();
    assert_eq!(root.unwrap().owner_id, "", "not handed to a missing one");
}

#[tokio::test]
async fn nothing_is_noted_of_a_name_nothing_is_kept_about() {
    let kernel = workspace().await;
    for (name, noted) in [("nobody", false), (PERSON, true)] {
        settle_as(&kernel, name, None, Served, T).await.unwrap();
        let state = state_of(&kernel, name).await.unwrap();
        assert_eq!(state.is_some(), noted, "{name}");
    }
}
