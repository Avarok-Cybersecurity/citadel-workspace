//! Receipt: strict ordering by seq, dedupe, tombstones and the commit frontier.

use citadel_multipath::inbox::{Accepted, Inbox, InboxRefusal};
use citadel_multipath::{Cid, DeviceId, MessageId, Seq};

const A: DeviceId = DeviceId {
    cid: Cid(1),
    device: [0; 16],
};
const B: DeviceId = DeviceId {
    cid: Cid(2),
    device: [0; 16],
};

fn id(n: u8) -> MessageId {
    MessageId([n; 16])
}

fn seqs(accepted: Accepted) -> Vec<u64> {
    match accepted {
        Accepted::Deliver(list) => list.iter().map(|r| r.seq.0).collect(),
        other => panic!("expected a delivery, got {other:?}"),
    }
}

#[test]
fn messages_are_handed_up_in_seq_order_only() {
    let mut inbox = Inbox::new(16, []);
    assert_eq!(
        inbox.accept(A, Seq(3), id(3), Some(vec![])),
        Ok(Accepted::Held)
    );
    assert_eq!(
        inbox.accept(A, Seq(2), id(2), Some(vec![])),
        Ok(Accepted::Held)
    );
    assert_eq!(
        seqs(inbox.accept(A, Seq(1), id(1), Some(vec![])).unwrap()),
        vec![1, 2, 3]
    );
}

#[test]
fn a_gap_is_held_however_long_it_lasts() {
    let mut inbox = Inbox::new(16, []);
    for n in 2..=10 {
        assert_eq!(
            inbox.accept(A, Seq(n), id(n as u8), Some(vec![])),
            Ok(Accepted::Held),
            "seq {n}"
        );
    }
    assert_eq!(
        seqs(inbox.accept(A, Seq(1), id(1), Some(vec![])).unwrap()),
        (1..=10).collect::<Vec<_>>()
    );
}

#[test]
fn duplicates_are_recognised_whether_handed_up_or_held() {
    let mut inbox = Inbox::new(16, []);
    seqs(inbox.accept(A, Seq(1), id(1), Some(vec![])).unwrap());
    assert_eq!(
        inbox.accept(A, Seq(1), id(1), Some(vec![])),
        Ok(Accepted::Duplicate)
    );
    assert_eq!(
        inbox.accept(A, Seq(3), id(3), Some(vec![])),
        Ok(Accepted::Held)
    );
    assert_eq!(
        inbox.accept(A, Seq(3), id(3), Some(vec![])),
        Ok(Accepted::Duplicate)
    );
}

#[test]
fn a_seq_reused_with_another_id_is_refused() {
    let mut inbox = Inbox::new(16, []);
    assert_eq!(
        inbox.accept(A, Seq(2), id(2), Some(vec![])),
        Ok(Accepted::Held)
    );
    assert_eq!(
        inbox.accept(A, Seq(2), id(9), Some(vec![])),
        Err(InboxRefusal::SeqReused { seq: Seq(2) })
    );
}

#[test]
fn streams_from_different_senders_do_not_block_each_other() {
    let mut inbox = Inbox::new(16, []);
    assert_eq!(
        inbox.accept(A, Seq(2), id(2), Some(vec![])),
        Ok(Accepted::Held)
    );
    assert_eq!(
        seqs(inbox.accept(B, Seq(1), id(1), Some(vec![])).unwrap()),
        vec![1]
    );
}

#[test]
fn holding_is_capped_in_total_and_refused_not_dropped() {
    let mut inbox = Inbox::new(2, []);
    assert_eq!(
        inbox.accept(A, Seq(5), id(5), Some(vec![])),
        Ok(Accepted::Held)
    );
    assert_eq!(
        inbox.accept(B, Seq(5), id(5), Some(vec![])),
        Ok(Accepted::Held)
    );
    assert_eq!(
        inbox.accept(A, Seq(6), id(6), Some(vec![])),
        Err(InboxRefusal::Full { cap: 2 })
    );
    assert_eq!(
        seqs(inbox.accept(A, Seq(1), id(1), Some(vec![])).unwrap()),
        vec![1],
        "in-order traffic still flows"
    );
}

#[test]
fn the_commit_frontier_never_passes_what_was_handed_up_and_never_falls() {
    let mut inbox = Inbox::new(16, [(A, Seq(4))]);
    assert_eq!(
        inbox.accept(A, Seq(4), id(4), Some(vec![])),
        Ok(Accepted::Duplicate),
        "resumed frontier"
    );
    assert_eq!(inbox.commit(A, Seq(9)), Seq(4));
    seqs(inbox.accept(A, Seq(5), id(5), Some(vec![])).unwrap());
    assert_eq!(inbox.commit(A, Seq(5)), Seq(5));
    assert_eq!(inbox.commit(A, Seq(2)), Seq(5));
}

#[test]
fn a_tombstone_fills_its_place_without_being_handed_up_and_commits_itself() {
    let mut inbox = Inbox::new(16, []);
    assert_eq!(
        inbox.accept(A, Seq(2), id(2), Some(b"two".to_vec())),
        Ok(Accepted::Held)
    );
    assert_eq!(
        seqs(inbox.accept(A, Seq(1), id(1), None).unwrap()),
        vec![2],
        "only seq 2 is handed up"
    );
    assert_eq!(
        inbox.commit(A, Seq(0)),
        Seq(1),
        "the tombstone needs no caller commit"
    );
    assert_eq!(inbox.commit(A, Seq(2)), Seq(2));
    assert_eq!(
        inbox.accept(A, Seq(1), id(1), Some(b"late".to_vec())),
        Ok(Accepted::Duplicate)
    );
}

#[test]
fn a_tombstone_after_uncommitted_messages_waits_for_their_commit() {
    let mut inbox = Inbox::new(16, []);
    assert_eq!(
        seqs(inbox.accept(A, Seq(1), id(1), Some(vec![])).unwrap()),
        vec![1]
    );
    assert_eq!(
        seqs(inbox.accept(A, Seq(2), id(2), None).unwrap()),
        Vec::<u64>::new()
    );
    assert_eq!(
        inbox.commit(A, Seq(0)),
        Seq(0),
        "seq 1 is still the caller's"
    );
    assert_eq!(
        inbox.commit(A, Seq(1)),
        Seq(2),
        "committing seq 1 carries the tombstone above it"
    );
}

#[test]
fn a_held_message_and_its_tombstone_are_one_seq_not_a_conflict() {
    let mut inbox = Inbox::new(16, []);
    assert_eq!(
        inbox.accept(A, Seq(2), id(2), Some(vec![])),
        Ok(Accepted::Held)
    );
    assert_eq!(
        inbox.accept(A, Seq(2), id(200), None),
        Ok(Accepted::Duplicate)
    );
    assert_eq!(inbox.accept(A, Seq(3), id(201), None), Ok(Accepted::Held));
    assert_eq!(
        inbox.accept(A, Seq(3), id(3), Some(vec![])),
        Ok(Accepted::Duplicate)
    );
    assert_eq!(
        seqs(inbox.accept(A, Seq(1), id(1), Some(vec![])).unwrap()),
        vec![1, 2]
    );
}
