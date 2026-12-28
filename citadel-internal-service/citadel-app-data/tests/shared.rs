//! Several members' copies of one shared folder, talking as over a topic.
#![allow(clippy::unwrap_used)] // a test fails where it unwraps

mod support;

use citadel_app_data::fs::{Filesystem, Kv, MemKv};
use citadel_app_data::shared::{Event, Volume};
use std::io::ErrorKind;
use support::{member, refused, talk, CutOff, Member, LIMITS};

async fn listing(m: &Member) -> Vec<(String, String)> {
    let mut found = Vec::new();
    let mut open = vec![std::path::PathBuf::new()];
    while let Some(dir) = open.pop() {
        for entry in m.files.read_dir(&dir).await.unwrap().map(|e| e.unwrap()) {
            let name = entry.path().to_str().unwrap().to_string();
            if entry.file_type().unwrap().is_dir() {
                open.push(entry.path());
                found.push((name + "/", String::new()));
            } else {
                found.push((name, m.files.read_to_string(entry.path()).await.unwrap()));
            }
        }
    }
    found.sort();
    found
}

async fn same(members: &[&Member]) -> Vec<(String, String)> {
    let first = listing(members[0]).await;
    for m in members {
        assert_eq!(listing(m).await, first, "{}", m.name);
    }
    first
}

fn file(name: &str, text: &str) -> (String, String) {
    (name.into(), text.into())
}

#[tokio::test]
async fn a_change_reaches_everyone_and_a_late_member_gets_everything() {
    let (mut ann, mut bob) = (member("ann").await, member("bob").await);
    talk(&mut [&mut ann, &mut bob], 10).await;
    ann.files.create_dir("docs").await.unwrap();
    ann.files.write("docs/a.md", "one").await.unwrap();
    talk(&mut [&mut ann, &mut bob], 10).await;
    let changed = |path: &str| Event::Changed {
        path: path.into(),
        by: "ann".into(),
    };
    assert_eq!(bob.events, [changed("docs"), changed("docs/a.md")]);
    bob.files.write("docs/a.md", "two").await.unwrap();
    talk(&mut [&mut ann, &mut bob], 10).await;

    let mut cat = member("cat").await;
    talk(&mut [&mut bob, &mut cat], 10).await;
    assert_eq!(
        same(&[&ann, &bob, &cat]).await,
        [file("docs/", ""), file("docs/a.md", "two")]
    );
}

#[tokio::test]
async fn changes_made_apart_meet_and_neither_version_is_lost() {
    let (mut ann, mut bob) = (member("ann").await, member("bob").await);
    ann.files.write("notes.md", "start").await.unwrap();
    talk(&mut [&mut ann, &mut bob], 10).await;
    ann.files.write("notes.md", "ann's").await.unwrap();
    bob.files.write("notes.md", "bob's").await.unwrap();
    bob.files.write("other.md", "only bob").await.unwrap();
    talk(&mut [&mut ann, &mut bob], 60).await;

    let files = same(&[&ann, &bob]).await;
    assert_eq!(files.len(), 3, "{files:?}");
    let conflict = files
        .iter()
        .find(|(n, _)| n.contains("(conflict from "))
        .unwrap()
        .clone();
    let kept = files.iter().find(|(n, _)| n == "notes.md").unwrap();
    let mut both = [conflict.1.as_str(), kept.1.as_str()];
    both.sort();
    assert_eq!(both, ["ann's", "bob's"]);
    assert!(conflict.0.ends_with(").md"));

    // Settled once, by anyone, for everyone.
    ann.files.rename(&conflict.0, "notes-2.md").await.unwrap();
    talk(&mut [&mut ann, &mut bob], 60).await;
    let names: Vec<String> = same(&[&ann, &bob])
        .await
        .into_iter()
        .map(|(n, _)| n)
        .collect();
    assert_eq!(names, ["notes-2.md", "notes.md", "other.md"]);
}

#[tokio::test]
async fn only_a_deletion_deletes_and_an_edit_meanwhile_wins() {
    let (mut ann, mut bob) = (member("ann").await, member("bob").await);
    ann.files.write("a", "a").await.unwrap();
    ann.files.create_dir("d").await.unwrap();
    ann.files.write("d/b", "b").await.unwrap();
    talk(&mut [&mut ann, &mut bob], 10).await;

    ann.files.remove_file("a").await.unwrap();
    ann.files.remove_dir_all("d").await.unwrap();
    bob.files.write("d/b", "edited").await.unwrap();
    let mut empty = member("new").await;
    talk(&mut [&mut ann, &mut bob, &mut empty], 60).await;
    let left = same(&[&ann, &bob, &empty]).await;
    assert_eq!(left, [file("d/", ""), file("d/b", "edited")]);
    assert!(bob.events.contains(&Event::Removed { path: "a".into() }));
    ann.files.write("a", "again").await.unwrap();
    talk(&mut [&mut ann, &mut bob, &mut empty], 60).await;
    assert_eq!(bob.files.read_to_string("a").await.unwrap(), "again");
}

#[tokio::test]
async fn a_large_file_goes_in_pieces_and_lost_messages_are_made_good() {
    let (mut ann, mut bob) = (member("ann").await, member("bob").await);
    talk(&mut [&mut ann, &mut bob], 10).await;
    let large: Vec<u8> = (0..300_000u32).map(|n| (n * 7 % 251) as u8).collect();
    ann.files.write("large", &large).await.unwrap();
    let lost = support::Outbox::default();
    ann.files.tick(&lost, 1000).await.unwrap();
    talk(&mut [&mut ann, &mut bob], 20).await;
    assert!(!bob.files.exists("large").await.unwrap());
    lost.0.lock().unwrap().clear();
    // Nobody is told of the loss; the ids are said again.
    ann.files.tick(&lost, 300_000).await.unwrap();
    let kept = std::mem::take(&mut *lost.0.lock().unwrap());
    for message in kept {
        bob.files.receive("ann", &message).await.unwrap();
    }
    let took = talk(&mut [&mut ann, &mut bob], 60).await;
    assert_eq!(bob.files.read("large").await.unwrap(), large);
    assert!(took < 10, "{took} seconds");
}

#[tokio::test]
async fn a_program_cut_off_anywhere_keeps_the_old_file_or_the_new_one() {
    let large = vec![b'x'; 500_000];
    for writes in 0..12 {
        let kv = MemKv::default();
        let whole = Volume::open(kv.clone(), "team", "ann", LIMITS)
            .await
            .unwrap();
        whole.write("f", vec![b'o'; 250_000]).await.unwrap();
        let cut = Volume::open(CutOff::after(&kv, writes), "team", "ann", LIMITS)
            .await
            .unwrap();
        let done = cut.write("f", &large).await.is_ok();
        let again = Volume::open(kv.clone(), "team", "ann", LIMITS)
            .await
            .unwrap();
        let now = again.read("f").await.unwrap();
        assert!(
            now == large || (!done && now == vec![b'o'; 250_000]),
            "after {writes}"
        );
        // One record, and the chunks of the version that stands: nothing is left over for long.
        again
            .tick(&support::Outbox::default(), 60_000)
            .await
            .unwrap();
        assert_eq!(
            kv.keys().len(),
            if now == large { 4 } else { 3 },
            "after {writes}"
        );
    }
}

#[tokio::test]
async fn two_windows_of_one_member_are_one_copy() {
    let kv = MemKv::default();
    let one = Volume::open(kv.clone(), "team", "ann", LIMITS)
        .await
        .unwrap();
    let two = Volume::open(kv.clone(), "team", "ann", LIMITS)
        .await
        .unwrap();
    one.write("a", "1").await.unwrap();
    assert_eq!(two.refresh().await.unwrap().len(), 1);
    one.write("a", "2").await.unwrap();
    assert_eq!(
        two.read_to_string("a").await.unwrap(),
        "2",
        "read after the old one was dropped"
    );
}

#[tokio::test]
async fn limits_are_told_and_what_arrives_unsound_changes_nothing() {
    let mut ann = member("ann").await;
    let too_large = vec![0; LIMITS.max_file_bytes + 1];
    refused(
        ann.files.write("f", &too_large).await,
        ErrorKind::FileTooLarge,
    );
    for n in 0..3 {
        ann.files
            .write(format!("f{n}"), vec![n; LIMITS.max_file_bytes])
            .await
            .unwrap();
    }
    refused(ann.files.write("g", "more").await, ErrorKind::StorageFull);
    refused(ann.files.write("../g", "x").await, ErrorKind::InvalidInput);
    ann.files.remove_file("f0").await.unwrap();
    ann.files.write("g", "more").await.unwrap();

    let before = ann.kv.keys();
    let mut noise = vec![1u8];
    for n in 0..2000u32 {
        noise.push((n * 37 % 256) as u8);
        ann.files
            .receive("mallory", &noise[..noise.len().min(200)])
            .await
            .unwrap();
        ann.files
            .receive("mallory", &noise[noise.len().saturating_sub(40)..])
            .await
            .unwrap();
    }
    assert_eq!(ann.kv.keys(), before);
    talk(&mut [&mut ann], 5).await;
}

#[tokio::test]
async fn a_name_that_is_no_name_is_refused() {
    for name in ["", "a/b", "..//", "a\0"] {
        let opened = Volume::open(MemKv::default(), name, "ann", LIMITS).await;
        refused(opened.map(|_| ()), ErrorKind::InvalidInput);
    }
    let kv = MemKv::default();
    kv.set("sh/team/v/zz", vec![1, 2, 3]).await.unwrap();
    let opened = Volume::open(kv.clone(), "team", "ann", LIMITS)
        .await
        .unwrap();
    assert!(!opened.exists("zz").await.unwrap());
}

#[tokio::test]
async fn writes_started_together_follow_each_other() {
    let ann = member("ann").await;
    let (one, two) = tokio::join!(ann.files.write("a", "1"), ann.files.write("a", "2"));
    one.and(two).unwrap();
    assert_eq!(listing(&ann).await, [file("a", "2")]);
}
