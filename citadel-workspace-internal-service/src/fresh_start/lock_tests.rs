//! The store is held before its format is read: a second agent never offers, or removes, a store
//! another agent runs on, and the agent that starts fresh holds the new one.

use super::tests::{earlier_dir, run, Recorder, Says};
use super::*;
use citadel_internal_service::data_format::FORMAT_MARKER;

#[test]
fn a_store_another_agent_holds_is_never_offered_for_a_fresh_start() {
    let (_root, dir) = earlier_dir();
    let running = StoreLock::hold_dir(&dir).unwrap();
    let disposer = Recorder::default();
    let refused = run(&dir, &Says(Answer::StartFresh), &disposer, None).unwrap_err();
    let said = refused.to_string();
    assert!(
        said.contains("Another Citadel agent is already running"),
        "{said}"
    );
    assert!(
        refused.downcast_ref::<Refused>().is_none(),
        "not an offer: {said}"
    );
    assert!(disposer.0.borrow().is_empty(), "nothing was disposed of");
    assert!(dir.join("accounts.db").exists());
    assert_eq!(
        std::fs::read_to_string(dir.join(FORMAT_MARKER)).unwrap(),
        "1"
    );
    drop(running);
}

#[test]
fn starting_fresh_holds_the_new_store() {
    let (_root, dir) = earlier_dir();
    let ports = Ports {
        prompt: &Says(Answer::StartFresh),
        disposer: &Recorder::default(),
        status: None,
        home: None,
    };
    let held = ensure_readable(&dir, &ports).unwrap();
    assert!(!dir.join("accounts.db").exists(), "the earlier store went");
    assert!(
        matches!(
            StoreLock::hold_dir(&dir),
            Err(citadel_internal_service::store_lock::StoreLockError::Held { .. })
        ),
        "a second agent is refused the new store"
    );
    drop(held);
    StoreLock::hold_dir(&dir).expect("free once the agent lets go");
}

#[test]
fn a_readable_store_is_held_by_the_agent_that_checked_it() {
    let parent = tempfile::tempdir().unwrap();
    let dir = parent.path().join("new-store");
    let ports = Ports {
        prompt: &Says(Answer::Quit),
        disposer: &Recorder::default(),
        status: None,
        home: None,
    };
    let held = ensure_readable(&dir, &ports).unwrap();
    assert!(
        StoreLock::hold_dir(&dir).is_err(),
        "held while the agent runs"
    );
    drop(held);
    ensure_readable(&dir, &ports).expect("a store holding only the lock file reads as its own");
}
