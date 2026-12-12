use super::{StoreLock, StoreLockError, STORE_LOCK_FILE};
use citadel_sdk::prelude::BackendType;

fn filesystem(dir: &std::path::Path) -> BackendType {
    BackendType::Filesystem(dir.to_string_lossy().into_owned())
}

#[test]
fn a_second_agent_on_a_held_store_is_refused_and_told_which_store() {
    let store = tempfile::tempdir().unwrap();
    let _first = StoreLock::hold(&filesystem(store.path())).unwrap();
    let refused = StoreLock::hold(&filesystem(store.path())).unwrap_err();
    assert!(
        matches!(&refused, StoreLockError::Held { store: s } if s == store.path()),
        "{refused:?}"
    );
    let said = refused.to_string();
    assert!(said.contains(&store.path().display().to_string()), "{said}");
    assert!(said.contains("Another Citadel agent"), "{said}");
}

#[test]
fn a_store_is_free_again_once_its_agent_lets_go() {
    let store = tempfile::tempdir().unwrap();
    let first = StoreLock::hold_dir(store.path()).unwrap();
    drop(first);
    StoreLock::hold_dir(store.path()).expect("the store is free once the first lets go");
    assert!(store.path().join(STORE_LOCK_FILE).is_file());
}

#[test]
fn a_lock_file_left_behind_holds_nothing() {
    let store = tempfile::tempdir().unwrap();
    std::fs::write(
        store.path().join(STORE_LOCK_FILE),
        b"left by a crashed agent",
    )
    .unwrap();
    StoreLock::hold_dir(store.path()).expect("only a held lock refuses");
    assert_eq!(
        std::fs::read(store.path().join(STORE_LOCK_FILE)).unwrap(),
        b"left by a crashed agent",
        "the lock file is never truncated"
    );
}

#[test]
fn two_stores_are_held_apart() {
    let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let _one = StoreLock::hold_dir(one.path()).unwrap();
    StoreLock::hold_dir(two.path()).expect("another store is not held");
}

#[test]
fn a_store_that_does_not_exist_is_not_created() {
    let parent = tempfile::tempdir().unwrap();
    let missing = parent.path().join("never-made");
    let refused = StoreLock::hold_dir(&missing).unwrap_err();
    assert!(
        matches!(refused, StoreLockError::Unavailable { .. }),
        "{refused:?}"
    );
    assert!(!missing.exists(), "the agent creates and checks its store");
}

#[test]
fn memory_holds_no_store() {
    assert!(StoreLock::hold(&BackendType::InMemory).unwrap().is_none());
}

#[cfg(unix)]
#[test]
fn a_symlink_at_the_lock_files_name_is_not_followed() {
    let (store, elsewhere) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let target = elsewhere.path().join("target");
    std::os::unix::fs::symlink(&target, store.path().join(STORE_LOCK_FILE)).unwrap();
    let refused = StoreLock::hold_dir(store.path()).unwrap_err();
    assert!(
        matches!(refused, StoreLockError::Unavailable { .. }),
        "{refused:?}"
    );
    assert!(!target.exists(), "nothing was created through the link");
}
