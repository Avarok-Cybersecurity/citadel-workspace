use super::*;

const SMALL: InboxLimits = InboxLimits {
    per_peer_bytes: 100,
    per_peer_frames: 3,
    per_account_bytes: 150,
    max_age_ms: 1_000,
};

fn peers_and_sizes(index: &Index) -> Vec<(u64, u64)> {
    index.entries.iter().map(|e| (e.peer, e.bytes)).collect()
}

#[test]
fn frames_are_numbered_in_arrival_order() {
    let mut index = Index::default();
    let seqs: Vec<u64> = (0..3)
        .map(|_| index.admit(7, 10, 0, &SMALL).expect("fits").0)
        .collect();
    assert_eq!(seqs, vec![0, 1, 2]);
}

#[test]
fn a_peer_over_its_size_loses_its_own_oldest_frames_first() {
    let mut index = Index::default();
    let _ = index.admit(8, 40, 0, &SMALL).unwrap();
    let _ = index.admit(7, 40, 1, &SMALL).unwrap();
    let _ = index.admit(7, 40, 2, &SMALL).unwrap();
    let (_, evicted) = index.admit(7, 40, 3, &SMALL).unwrap();
    let let_go: Vec<(u64, LetGo)> = evicted.iter().map(|e| (e.entry.peer, e.why)).collect();
    // Peer 8's frame is older but within its own size: only peer 7 pays for peer 7.
    assert_eq!(let_go[0], (7, LetGo::PeerBytes));
    assert!(index.entries.iter().any(|e| e.peer == 8));
}

#[test]
fn a_peer_over_its_number_of_frames_loses_its_oldest() {
    let mut index = Index::default();
    for at in 0..3 {
        let _ = index.admit(7, 1, at, &SMALL).unwrap();
    }
    let (seq, evicted) = index.admit(7, 1, 3, &SMALL).unwrap();
    assert_eq!(evicted.len(), 1);
    assert_eq!(
        (evicted[0].entry.seq, evicted[0].why),
        (0, LetGo::PeerFrames)
    );
    assert_eq!(index.entries.last().map(|e| e.seq), Some(seq));
}

#[test]
fn the_account_over_its_size_loses_the_oldest_frame_of_any_peer() {
    let mut index = Index::default();
    let _ = index.admit(1, 60, 0, &SMALL).unwrap();
    let _ = index.admit(2, 60, 1, &SMALL).unwrap();
    let (_, evicted) = index.admit(3, 60, 2, &SMALL).unwrap();
    assert_eq!(evicted.len(), 1);
    assert_eq!(
        (evicted[0].entry.peer, evicted[0].why),
        (1, LetGo::AccountBytes)
    );
    assert_eq!(peers_and_sizes(&index), vec![(2, 60), (3, 60)]);
}

#[test]
fn a_frame_larger_than_a_peer_may_keep_is_refused_and_nothing_else_goes() {
    let mut index = Index::default();
    let _ = index.admit(7, 10, 0, &SMALL).unwrap();
    assert_eq!(index.admit(7, 101, 1, &SMALL), Err(LetGo::TooLarge));
    assert_eq!(peers_and_sizes(&index), vec![(7, 10)]);
}

#[test]
fn frames_past_the_age_limit_expire_and_younger_ones_stay() {
    let mut index = Index::default();
    let _ = index.admit(7, 1, 0, &SMALL).unwrap();
    let _ = index.admit(7, 1, 500, &SMALL).unwrap();
    let expired = index.expire(1_200, &SMALL);
    assert_eq!(expired.len(), 1);
    assert_eq!(
        (expired[0].entry.at_ms, expired[0].why),
        (0, LetGo::Expired)
    );
    assert_eq!(index.entries.len(), 1);
}

#[tokio::test]
async fn the_index_and_frames_round_trip_and_an_empty_index_is_removed() {
    use crate::kernel::conversations::kv::MemoryKv;
    let kv = MemoryKv::default();
    let mut index = Index::default();
    let (seq, _) = index.admit(7, 3, 0, &SMALL).unwrap();
    let kept = Kept {
        request_id: None,
        message: vec![1, 2, 3],
    };
    write(&kv, &index, Some((seq, &kept)), &[]).await.unwrap();
    assert_eq!(load_index(&kv).await.unwrap(), index);
    let read = load_frame(&kv, seq).await.unwrap().expect("stored");
    assert_eq!(read.message, vec![1, 2, 3]);
    index.entries.clear();
    write(&kv, &index, None, &[seq]).await.unwrap();
    assert!(kv.0.lock().is_empty(), "nothing is left behind");
}

#[test]
fn its_keys_are_ones_no_window_may_name() {
    use crate::kernel::requests::local_db::reserved_key;
    assert!(reserved_key(INDEX_KEY).is_some());
    assert!(reserved_key(&frame_key(42)).is_some());
}
