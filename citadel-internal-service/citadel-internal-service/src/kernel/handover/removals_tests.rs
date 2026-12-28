use super::*;
use crate::kernel::handover::removal_note::{deleted, LASTS_MS};
use citadel_sdk::prelude::AccountSigningKey;

const NOW: u64 = 1_800_000_000_000;

fn note(cid: u64, made_at_ms: u64) -> RemovalNote {
    deleted(&AccountSigningKey::from_seed([1; 32]), cid, made_at_ms)
}

fn opened(backend: &BackendType) -> RemovedAccounts {
    let removals = RemovedAccounts::default();
    removals.open(backend).unwrap();
    removals
}

fn cids(notes: &[RemovalNote]) -> Vec<u64> {
    notes.iter().map(|note| note.cid).collect()
}

#[tokio::test]
async fn a_note_is_kept_until_it_is_settled_and_across_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let backend = BackendType::Filesystem(dir.path().to_string_lossy().into_owned());
    let first = opened(&backend);
    first.note(note(7, NOW)).await.unwrap();
    first.note(note(8, NOW)).await.unwrap();
    first.removes(9, b"a key", NOW).await.unwrap();
    drop(first);

    let again = opened(&backend);
    assert_eq!(cids(&again.notes(NOW).await.unwrap()), [7, 8]);
    let of = |cid, made_at_ms| SettledRemoval { cid, made_at_ms };
    again.settled(&[of(7, NOW), of(8, NOW + 1)]).await.unwrap();
    assert_eq!(cids(&again.notes(NOW).await.unwrap()), [8]);
    let noted = AccountSigningKey::from_seed([1; 32]).public_key();
    for (cid, key, ended) in [
        (9, Some(b"a key".as_slice()), true),
        (9, Some(b"another".as_slice()), false),
        (9, None, true),
        (8, Some(noted.as_slice()), true),
        (8, Some(b"a key".as_slice()), false),
        (8, None, true),
        (7, None, false),
    ] {
        assert_eq!(again.ended(cid, key).await.unwrap(), ended, "{cid} {key:?}");
    }
    assert!(again.knows(9).await.unwrap());
    assert!(!again.knows(8).await.unwrap());
}

#[tokio::test]
async fn it_ends_after_ninety_days() {
    let removals = opened(&BackendType::InMemory);
    removals.note(note(7, NOW)).await.unwrap();
    assert_eq!(removals.notes(NOW + LASTS_MS).await.unwrap().len(), 1);
    assert_eq!(removals.notes(NOW + LASTS_MS + 1).await.unwrap(), []);
    assert_eq!(removals.notes(NOW).await.unwrap(), [], "for good");
}

#[tokio::test]
async fn the_oldest_goes_when_there_are_too_many() {
    let removals = opened(&BackendType::InMemory);
    for cid in 0..=AT_MOST as u64 {
        removals.note(note(cid, NOW)).await.unwrap();
    }
    let kept = cids(&removals.notes(NOW).await.unwrap());
    assert_eq!(kept, (1..=AT_MOST as u64).collect::<Vec<_>>());
}

#[test]
fn a_connection_is_told_only_of_its_own() {
    let removals = RemovedAccounts::default();
    let (one, two) = (Uuid::from_u128(1), Uuid::from_u128(2));
    let settled = SettledRemoval {
        cid: 7,
        made_at_ms: NOW,
    };
    removals.answer(one, settled);
    assert_eq!(removals.told(one), [settled]);
    assert_eq!(removals.told(two), []);
}
