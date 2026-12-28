//! What only a member with a program of their own can send.

use super::version::{Kind, Version};
use super::wire::{haves, pack, unpack, Wire, MIN_MESSAGE_BYTES};
use super::{Limits, Volume};
use crate::fs::{Filesystem, MemKv};
use citadel_app_sdk_types::Bytes;

fn made(path: &str, len: u32, contents: &[u8]) -> Vec<u8> {
    let sha = Bytes(crate::blob::sha(contents).to_vec());
    let version = Version::after(&[], path, Kind::File { len, sha }, "mallory");
    let data = Some(Bytes(contents.to_vec()));
    pack(&Wire::Put { version, data })
}

#[tokio::test]
async fn paths_out_of_the_folder_false_sizes_and_false_hashes_are_passed_over() {
    let limits = Limits::for_topic(16_384, 4);
    let ann = Volume::open(MemKv::default(), "team", "ann", limits)
        .await
        .unwrap();
    for path in [
        "../x",
        "/x",
        "a//x",
        "a/../x",
        "c:x",
        "NUL",
        "",
        &"x".repeat(201),
    ] {
        assert!(
            ann.receive("mallory", &made(path, 1, b"x"))
                .await
                .unwrap()
                .is_empty(),
            "{path}"
        );
    }
    assert!(ann
        .receive("mallory", &made("x", 2, b"x"))
        .await
        .unwrap()
        .is_empty());
    assert!(ann
        .receive("mallory", &made("x", u32::MAX, b"x"))
        .await
        .unwrap()
        .is_empty());
    assert_eq!(ann.read_dir("").await.unwrap().count(), 0);
    assert_eq!(
        ann.receive("mallory", &made("x", 1, b"x"))
            .await
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn the_longest_messages_fit_the_least_topic() {
    let mut version = Version::after(&[], &"é".repeat(100), Kind::Dir, &"m".repeat(128));
    for _ in 0..600 {
        version = Version::after(&[&version], &version.path, Kind::Gone, &version.author);
    }
    assert!(version.is_sound(0));
    let longest = pack(&Wire::Put {
        version: version.clone(),
        data: None,
    });
    assert!(longest.len() <= MIN_MESSAGE_BYTES, "{}", longest.len());
    let ids = vec![version.id(); 5000];
    for message in haves(&ids, MIN_MESSAGE_BYTES) {
        let bytes = pack(&message);
        assert!(bytes.len() <= MIN_MESSAGE_BYTES, "{}", bytes.len());
        assert_eq!(unpack(&bytes), Some(message));
    }
}

/// What `from` has to say, said to `to`.
async fn tell(from: &Volume<MemKv>, name: &str, to: &Volume<MemKv>) {
    struct Said(std::sync::Mutex<Vec<Vec<u8>>>);
    impl super::Link for Said {
        fn publish(&self, message: Vec<u8>) -> std::io::Result<()> {
            self.0.lock().unwrap().push(message);
            Ok(())
        }
    }
    let said = Said(Default::default());
    for _ in 0..5 {
        from.tick(&said, 1000).await.unwrap();
    }
    for message in said.0.into_inner().unwrap() {
        to.receive(name, &message).await.unwrap();
    }
}

#[tokio::test]
async fn a_file_said_to_have_been_changed_too_often_can_still_be_changed() {
    for depth in [u32::MAX - 1, u32::MAX] {
        let limits = Limits::for_topic(16_384, 4);
        let ann = Volume::open(MemKv::default(), "team", "ann", limits);
        let bob = Volume::open(MemKv::default(), "team", "bob", limits);
        let (ann, bob) = (ann.await.unwrap(), bob.await.unwrap());
        let mut version = Version::after(&[], "f", Kind::Gone, "mallory");
        let sha = Bytes(crate::blob::sha(b"x").to_vec());
        (version.kind, version.depth) = (Kind::File { len: 1, sha }, depth);
        let data = Some(Bytes(b"x".to_vec()));
        let hostile = pack(&Wire::Put { version, data });
        ann.receive("mallory", &hostile).await.unwrap();
        bob.receive("mallory", &hostile).await.unwrap();
        assert_eq!(bob.read_to_string("f").await.unwrap(), "x");
        for edit in ["one", "two"] {
            ann.write("f", edit).await.unwrap();
            tell(&ann, "ann", &bob).await;
            assert_eq!(bob.read_to_string("f").await.unwrap(), edit);
            assert_eq!(bob.read_dir("").await.unwrap().count(), 1);
        }
    }
}
