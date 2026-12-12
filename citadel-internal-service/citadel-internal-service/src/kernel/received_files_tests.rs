use super::*;
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::requests::file::file_identity::{identify, FileIdentity};
use std::collections::HashSet;

const ME: LeaseHolder = LeaseHolder::InstalledAgent;

fn identity() -> (tempfile::TempDir, FileIdentity) {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("photo.png");
    std::fs::write(&file, b"png").unwrap();
    let identity = identify(&file).unwrap();
    (dir, identity)
}

fn file(path: &str, identity: &FileIdentity) -> Recorded {
    Recorded {
        saved: PathBuf::from(path),
        identity: identity.clone(),
        transfer: Some(ObjectId(u128::MAX)),
    }
}

const ALL_ON_DISK: &dyn Presence = &|_: &Path| true;

#[tokio::test]
async fn a_received_file_is_found_again_from_the_account_store_alone() {
    // A new agent process has no memory of the reception; only the account's store does.
    let (_dir, id) = identity();
    let store = MemoryKv::default();
    let received = file("/home/a/.citadel/transfers/9/photo.png", &id);
    record(&store, ME, 9, received.clone(), 100, ALL_ON_DISK)
        .await
        .unwrap();
    let found = lookup(&store, ME, 9, &received.saved, None).await.unwrap();
    assert_eq!(found, Found::Here(received));
}

#[tokio::test]
async fn a_record_of_an_older_agent_is_still_read() {
    let (_dir, id) = identity();
    let store = MemoryKv::default();
    let older = serde_json::json!({ "identity": &id, "recorded_at_secs": 100 });
    let older = serde_json::to_vec(&older).unwrap();
    store.set("received:9:/t/9/a.txt", older).await.unwrap();
    let found = lookup(&store, ME, 9, Path::new("/t/9/a.txt"), None)
        .await
        .unwrap();
    let expected = Recorded {
        transfer: None,
        ..file("/t/9/a.txt", &id)
    };
    assert_eq!(found, Found::Here(expected));
}

#[tokio::test]
async fn the_record_names_its_sender() {
    let (_dir, id) = identity();
    let store = MemoryKv::default();
    let saved = Path::new("/t/9/photo.png");
    record(&store, ME, 9, file("/t/9/photo.png", &id), 100, ALL_ON_DISK)
        .await
        .unwrap();
    assert_eq!(
        lookup(&store, ME, 10, saved, None).await.unwrap(),
        Found::Never,
        "another peer is not the sender"
    );
    assert_eq!(
        lookup(&store, ME, 9, Path::new("/t/9/other.png"), None)
            .await
            .unwrap(),
        Found::Never
    );
}

#[tokio::test]
async fn past_the_bound_only_the_oldest_files_no_longer_on_disk_are_dropped() {
    let (_dir, id) = identity();
    let store = MemoryKv::default();
    // Two of the files are gone from disk; the rest are still there.
    let gone: HashSet<PathBuf> = [PathBuf::from("/t/f1"), PathBuf::from("/t/f3")].into();
    let on_disk = move |p: &Path| !gone.contains(p);
    for i in 0..MAX_RECEIVED_RECORDS {
        record(
            &store,
            ME,
            9,
            file(&format!("/t/f{i}"), &id),
            i as u64,
            &on_disk,
        )
        .await
        .unwrap();
    }
    record(&store, ME, 9, file("/t/new", &id), 9999, &on_disk)
        .await
        .unwrap();
    assert_eq!(
        lookup(&store, ME, 9, Path::new("/t/f1"), None)
            .await
            .unwrap(),
        Found::Never,
        "the oldest gone file goes"
    );
    assert!(
        matches!(
            lookup(&store, ME, 9, Path::new("/t/f3"), None)
                .await
                .unwrap(),
            Found::Here(_)
        ),
        "one over, one dropped"
    );
    assert!(
        matches!(
            lookup(&store, ME, 9, Path::new("/t/f0"), None)
                .await
                .unwrap(),
            Found::Here(_)
        ),
        "a file still on disk is kept"
    );
}

#[tokio::test]
async fn files_still_on_disk_are_never_dropped_for_the_bound() {
    let (_dir, id) = identity();
    let store = MemoryKv::default();
    for i in 0..=MAX_RECEIVED_RECORDS {
        record(
            &store,
            ME,
            9,
            file(&format!("/t/f{i}"), &id),
            i as u64,
            ALL_ON_DISK,
        )
        .await
        .unwrap();
    }
    assert!(matches!(
        lookup(&store, ME, 9, Path::new("/t/f0"), None)
            .await
            .unwrap(),
        Found::Here(_)
    ));
}

const BROWSER: LeaseHolder = LeaseHolder::InPageAgent;

async fn found(store: &MemoryKv, me: LeaseHolder, at: &Path, transfer: Option<ObjectId>) -> Found {
    lookup(store, me, 9, at, transfer).await.unwrap()
}

#[tokio::test]
async fn a_file_the_other_agent_has_is_found_there_and_opened_here_once_moved() {
    let (_dir, id) = identity();
    let store = MemoryKv::default();
    let received = file("citadel/transfers/9/photo.png", &id);
    let at = received.saved.clone();
    record(&store, BROWSER, 9, received.clone(), 100, ALL_ON_DISK)
        .await
        .unwrap();
    assert_eq!(found(&store, ME, &at, None).await, Found::With(BROWSER));
    let listed = entries(&store).await.unwrap();
    let [entry] = listed.as_slice() else {
        panic!("one file was received: {listed:?}");
    };
    assert_eq!((entry.sender, entry.holder), (9, BROWSER));
    assert_eq!(entry.file, received);

    // Moved: the chat entry still names it as it did, and opens the copy.
    let copy = Recorded {
        transfer: None,
        ..file("/t/9/photo (1).png", &id)
    };
    assert!(moved_here(&store, ME, entry, copy.clone()).await.unwrap());
    let kept = Recorded {
        transfer: received.transfer,
        ..copy.clone()
    };
    assert_eq!(found(&store, ME, &at, None).await, Found::Here(kept));
    assert_eq!(found(&store, BROWSER, &at, None).await, Found::With(ME));
    // The record says it was moved already, so a second copy is not taken.
    assert!(!moved_here(&store, ME, entry, copy).await.unwrap());
}

/// A file moved away leaves its path free where it was, and the next of its name takes it.
#[tokio::test]
async fn two_files_received_at_one_path_are_each_found_by_their_transfer() {
    let (_dir, id) = identity();
    let store = MemoryKv::default();
    let at = PathBuf::from("citadel/transfers/9/photo.png");
    let brought = |by: u128, saved: &str| Recorded {
        transfer: Some(ObjectId(by)),
        ..file(saved, &id)
    };
    let here = "citadel/transfers/9/photo.png";
    record(&store, BROWSER, 9, brought(1, here), 100, ALL_ON_DISK)
        .await
        .unwrap();
    let first = entries(&store).await.unwrap().remove(0);
    let moved = brought(1, "/t/9/photo.png");
    assert!(moved_here(&store, ME, &first, moved.clone()).await.unwrap());
    record(&store, BROWSER, 9, brought(2, here), 200, ALL_ON_DISK)
        .await
        .unwrap();

    let (one, two) = (Some(ObjectId(1)), Some(ObjectId(2)));
    assert_eq!(found(&store, ME, &at, one).await, Found::Here(moved));
    assert_eq!(found(&store, BROWSER, &at, one).await, Found::With(ME));
    let second = Found::Here(brought(2, here));
    assert_eq!(found(&store, BROWSER, &at, two).await, second);
    assert_eq!(entries(&store).await.unwrap().len(), 2);
}

#[tokio::test]
async fn the_record_of_a_file_the_other_agent_has_is_never_dropped_for_the_bound() {
    let (_dir, id) = identity();
    let store = MemoryKv::default();
    let nothing_here: &dyn Presence = &|_: &Path| false;
    let theirs = file("citadel/transfers/9/photo.png", &id);
    record(&store, BROWSER, 9, theirs, 0, nothing_here)
        .await
        .unwrap();
    for i in 0..=MAX_RECEIVED_RECORDS {
        let mine = file(&format!("/t/f{i}"), &id);
        record(&store, ME, 9, mine, 1 + i as u64, nothing_here)
            .await
            .unwrap();
    }
    let mut kept = entries(&store).await.unwrap();
    kept.retain(|entry| entry.holder == BROWSER);
    assert_eq!(kept.len(), 1);
}
