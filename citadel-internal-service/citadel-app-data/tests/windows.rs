//! Two windows of one member over one store: what one does never harms what the other writes.
#![allow(clippy::unwrap_used)] // a test fails where it unwraps

mod support;
#[path = "support/windows.rs"]
mod windows;

use citadel_app_data::fs::{Filesystem, Kv, KvFs, MemKv};
use citadel_app_data::shared::Volume;
use support::{member, CutOff, Outbox, LIMITS};
use windows::{Call, Full, Meanwhile};

/// More than one chunk.
fn large() -> Vec<u8> {
    vec![b'x'; 300_000]
}

async fn window<K: Kv>(kv: K) -> Volume<K> {
    Volume::open(kv, "team", "ann", LIMITS).await.unwrap()
}

/// Long enough for what a cut-off left to be removed.
async fn minutes_pass<K: Kv>(volume: &Volume<K>) {
    for _ in 0..5 {
        volume.tick(&Outbox::default(), 60_000).await.unwrap();
    }
}

#[tokio::test]
async fn a_window_that_opens_while_another_writes_a_file_leaves_the_file_whole() {
    let kv = MemKv::default();
    let opened = {
        let kv = kv.clone();
        async move {
            // The writer waits here for as long as a suspended page may.
            minutes_pass(&window(kv).await).await;
        }
    };
    let store = Meanwhile::new(&kv, (Call::Set, "/v/", 0), opened);
    window(store.clone())
        .await
        .write("f", large())
        .await
        .unwrap();
    assert!(store.happened());
    assert_eq!(window(kv).await.read("f").await.unwrap(), large());
}

#[tokio::test]
async fn a_file_written_while_a_window_opens_is_there_afterwards() {
    for lists in 0..4 {
        let kv = MemKv::default();
        window(kv.clone()).await.write("old", "1").await.unwrap();
        let written = {
            let kv = kv.clone();
            async move {
                let other = window(kv).await;
                other.write("f", large()).await.unwrap();
                other.write("old", "2").await.unwrap();
            }
        };
        let store = Meanwhile::new(&kv, (Call::List, "sh/", lists), written);
        let opened = window(store.clone()).await;
        minutes_pass(&opened).await;
        assert!(store.happened() || lists > 1);
        let again = window(kv).await;
        if store.happened() {
            assert_eq!(again.read("f").await.unwrap(), large(), "at list {lists}");
            assert_eq!(again.read_to_string("old").await.unwrap(), "2");
        }
    }
}

#[tokio::test]
async fn contents_committed_while_they_are_cleared_away_stay() {
    for deleted in 0..2 {
        let kv = MemKv::default();
        // Cut off after both chunks, before the record.
        let cut = window(CutOff::after(&kv, 2)).await;
        cut.write("f", large()).await.unwrap_err();
        assert_eq!(kv.keys().len(), 2);
        let written = {
            let kv = kv.clone();
            async move { window(kv).await.write("f", large()).await.unwrap() }
        };
        let store = Meanwhile::new(&kv, (Call::Delete, "/c/", deleted), written);
        minutes_pass(&window(store.clone()).await).await;
        assert!(store.happened());
        assert_eq!(window(kv).await.read("f").await.unwrap(), large());
    }
}

#[tokio::test]
async fn a_window_that_has_no_room_leaves_what_another_took_in() {
    for of in ["/v/", "/c/", "/1"] {
        let bob = member("bob").await;
        bob.files.write("f", large()).await.unwrap();
        let sent = Outbox::default();
        for _ in 0..30 {
            bob.files.tick(&sent, 1000).await.unwrap();
        }
        let sent = sent.0.lock().unwrap().clone();
        let kv = MemKv::default();
        let (full, one) = (
            window(Full { kv: kv.clone(), of }).await,
            window(kv.clone()).await,
        );
        for message in &sent {
            one.receive("bob", message).await.unwrap();
        }
        for message in &sent {
            full.receive("bob", message).await.unwrap();
        }
        assert_eq!(window(kv).await.read("f").await.unwrap(), large(), "{of}");
    }
}

#[tokio::test]
async fn reclaiming_a_private_folder_leaves_a_file_being_written_whole() {
    for (call, of, after) in [(Call::Set, "fs/", 0), (Call::Delete, "fc/", 1)] {
        let kv = MemKv::default();
        let cut = KvFs::new(CutOff::after(&kv, 2));
        cut.write("f", large()).await.unwrap_err();
        let plain = KvFs::new(kv.clone());
        if call == Call::Set {
            let reclaimed = async move {
                plain.reclaim().await.unwrap();
            };
            let store = Meanwhile::new(&kv, (call, of, after), reclaimed);
            KvFs::new(store.clone()).write("f", large()).await.unwrap();
            assert!(store.happened());
        } else {
            let written = async move { plain.write("f", large()).await.unwrap() };
            let store = Meanwhile::new(&kv, (call, of, after), written);
            KvFs::new(store.clone()).reclaim().await.unwrap();
            assert!(store.happened());
        }
        let folder = KvFs::new(kv.clone());
        assert_eq!(folder.read("f").await.unwrap(), large());
        assert_eq!(folder.reclaim().await.unwrap(), 0);
    }
}

/// Two windows save the same over the same file; one of them then saves something else, and
/// clears away what that replaced just as the other's saving is done.
#[tokio::test]
async fn a_private_file_saved_again_as_it_was_stays_whole() {
    let kv = MemKv::default();
    KvFs::new(kv.clone()).write("f", large()).await.unwrap();
    let mut saved = Vec::new();
    for key in kv.keys() {
        let value = kv.get(&key).await.unwrap().unwrap();
        saved.push((key, value));
    }
    let again = {
        let kv = kv.clone();
        async move {
            for (key, value) in saved {
                kv.set(&key, value).await.unwrap();
            }
        }
    };
    let store = Meanwhile::new(&kv, (Call::Delete, "fc/", 0), again);
    let other = vec![b'y'; 300_000];
    KvFs::new(store.clone()).write("f", other).await.unwrap();
    assert!(store.happened());
    assert_eq!(KvFs::new(kv).read("f").await.unwrap(), large());
}
