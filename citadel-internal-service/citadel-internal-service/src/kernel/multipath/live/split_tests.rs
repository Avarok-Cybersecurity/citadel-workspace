use super::*;
use crate::kernel::ilm::own_mailbox::{encode, OwnFrame};
use citadel_multipath::{Cid, MessageId};

fn ilm_body() -> Vec<u8> {
    encode(&OwnFrame {
        to: [9; 16],
        about: None,
        frame: b"frame".to_vec(),
    })
}

const PHONE: DeviceId = DeviceId {
    cid: Cid(7),
    device: [1; 16],
};

fn item(seq: u64, body: Vec<u8>) -> Received {
    Received {
        from: PHONE,
        id: MessageId([seq as u8; 16]),
        seq: Seq(seq),
        body,
    }
}

fn split() -> Split {
    let mut split = Split::default();
    split.absorb(Inbound {
        received: vec![
            item(1, b"for a window".to_vec()),
            item(2, ilm_body()),
            item(3, b"also a window's".to_vec()),
        ],
        delivered: Vec::new(),
        expired: Vec::new(),
    });
    split
}

fn seqs(items: &[Received]) -> Vec<u64> {
    items.iter().map(|r| r.seq.0).collect()
}

#[test]
fn each_reader_is_handed_only_its_own() {
    let mut split = split();
    assert_eq!(seqs(&split.take_windows().received), [1, 3]);
    assert_eq!(seqs(&split.take_ilm()), [2]);
    assert!(split.take_windows().received.is_empty(), "handed twice");
}

/// Control: commit through whatever a reader names (no `kept` check) → the windows' commit
/// through 3 lets go of ILM's unread item 2.
#[test]
fn one_readers_commit_never_lets_go_of_the_others_unread_item() {
    let mut split = split();
    let windows = split.kept(Reader::Windows, &[(PHONE, Seq(3))]);
    assert_eq!(seqs(&windows), [1], "committed past ILM's unread item");
    let ilm = split.kept(Reader::Ilm, &[(PHONE, Seq(2))]);
    assert_eq!(seqs(&ilm), [3], "not committed once both kept theirs");
}

#[test]
fn an_item_absorbed_twice_is_handed_once() {
    let mut split = split();
    split.absorb(Inbound {
        received: vec![item(2, ilm_body())],
        delivered: Vec::new(),
        expired: Vec::new(),
    });
    assert_eq!(seqs(&split.take_ilm()), [2]);
}

fn wakes_between_reads() -> Split {
    let mut split = Split::default();
    split.absorb(Inbound {
        received: vec![
            item(1, crate::kernel::ilm::wake::WAKE_BODY.to_vec()),
            item(2, ilm_body()),
            item(3, crate::kernel::ilm::wake::WAKE_BODY.to_vec()),
        ],
        delivered: Vec::new(),
        expired: Vec::new(),
    });
    split
}

/// Control: classify a wake as a window's item → nobody keeps it, and the mailbox holds it (and
/// its sender re-deposits it) until it expires.
#[test]
fn a_wake_is_let_go_at_once_and_handed_to_no_reader() {
    let mut split = wakes_between_reads();
    assert_eq!(
        seqs(&split.keep_wakes()),
        [1],
        "the leading wake was not let go"
    );
    assert!(
        split.take_windows().received.is_empty(),
        "a window was handed a wake"
    );
    assert_eq!(seqs(&split.take_ilm()), [2]);
    assert!(split.keep_wakes().is_empty(), "let go twice");
    let ilm = split.kept(Reader::Ilm, &[(PHONE, Seq(2))]);
    assert_eq!(
        seqs(&ilm),
        [3],
        "the wake behind ILM's item waits only for it"
    );
}
