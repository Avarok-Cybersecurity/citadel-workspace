//! Which of the frames that waited here for a window are put back beside those of the record
//! that was taken, and that none is lost or doubled by a stop at any write. The store is a
//! stand-in that stops at a chosen write; the SDK's own cannot.

use super::*;
use crate::kernel::conversations::window_inbox::Kept;
use std::sync::Mutex;

const ALICE: u64 = 7;
const BOB: u64 = 8;
const CAROL: u64 = 9;

fn frame(text: &str) -> Vec<u8> {
    bincode2::serialize(&Kept {
        request_id: None,
        message: text.as_bytes().to_vec(),
    })
    .unwrap()
}

/// An inbox holding `frames` (seq, peer, arrived at, text) in that order.
fn inbox(next_seq: u64, frames: &[(u64, u64, u64, &str)]) -> Rows {
    let entries = frames
        .iter()
        .map(|&(seq, peer, at_ms, text)| Entry {
            seq,
            peer,
            bytes: frame(text).len() as u64,
            at_ms,
        })
        .collect();
    let mut rows: Rows = frames
        .iter()
        .map(|&(seq, _, _, text)| (frame_key(seq), frame(text)))
        .collect();
    let index = Index { next_seq, entries };
    let _none = rows.insert(INDEX_KEY.to_string(), bincode2::serialize(&index).unwrap());
    rows
}

fn applied(mut rows: Rows, changes: Vec<Written>) -> Rows {
    for (key, value) in changes {
        let _before = match value {
            Some(value) => rows.insert(key, value),
            None => rows.remove(&key),
        };
    }
    rows
}

/// What waits, as (peer, text), in the order a window is handed it.
fn texts(rows: &Rows) -> Vec<(u64, String)> {
    waiting(rows)
        .unwrap()
        .into_iter()
        .map(|(entry, bytes)| {
            let kept: Kept = bincode2::deserialize(&bytes).unwrap();
            (entry.peer, String::from_utf8(kept.message).unwrap())
        })
        .collect()
}

// Control: `merged` dropping the frames it adds (or keeping every held frame) → this fails.
#[test]
fn what_the_record_lacks_is_kept_in_arrival_order_and_what_it_has_is_not_doubled() {
    let theirs = inbox(2, &[(0, BOB, 10, "known"), (1, BOB, 30, "theirs")]);
    let here = waiting(&inbox(2, &[(0, BOB, 10, "known"), (1, CAROL, 20, "mine")])).unwrap();
    let after = applied(
        theirs.clone(),
        merged(ALICE, &theirs, here, &WINDOW_INBOX_LIMITS).unwrap(),
    );
    assert_eq!(
        texts(&after),
        [(BOB, "known"), (CAROL, "mine"), (BOB, "theirs")].map(|(p, t)| (p, t.to_string()))
    );
    assert_eq!(
        after.get(&frame_key(1)),
        Some(&frame("theirs")),
        "theirs keeps its number"
    );
    assert_eq!(
        index_of(&after).unwrap().next_seq,
        3,
        "the kept frame took a number theirs had not used"
    );
}

#[test]
fn a_kept_frame_that_does_not_fit_lets_go_of_the_oldest_and_its_record_goes() {
    let limits = InboxLimits {
        per_peer_frames: 2,
        ..WINDOW_INBOX_LIMITS
    };
    let theirs = inbox(2, &[(0, BOB, 10, "oldest"), (1, BOB, 30, "theirs")]);
    let here = waiting(&inbox(1, &[(0, BOB, 20, "mine")])).unwrap();
    let after = applied(
        theirs.clone(),
        merged(ALICE, &theirs, here, &limits).unwrap(),
    );
    assert_eq!(
        texts(&after),
        [(BOB, "mine"), (BOB, "theirs")].map(|(p, t)| (p, t.to_string()))
    );
    assert!(
        !after.contains_key(&frame_key(0)),
        "the frame let go leaves no record behind"
    );
}

#[derive(Default)]
struct Stops {
    account: Mutex<Rows>,
    aside: Mutex<Option<Vec<u8>>>,
    writes_left: Mutex<usize>,
}

impl Stops {
    fn writes(&self) -> Result<(), Refusal> {
        let mut left = self.writes_left.lock().unwrap();
        *left = left.checked_sub(1).ok_or(store_error("stopped"))?;
        Ok(())
    }

    async fn adopt(&self, record: &Rows) -> Result<u64, Refusal> {
        self.writes()?;
        *self.account.lock().unwrap() = record.clone();
        Ok(ALICE)
    }
}

#[async_trait]
impl InboxValues for Stops {
    async fn inbox(&self, _cid: u64) -> Result<Rows, Refusal> {
        Ok(self.account.lock().unwrap().clone())
    }
    async fn change_inbox(&self, _cid: u64, changes: Vec<Written>) -> Result<(), Refusal> {
        self.writes()?;
        let mut account = self.account.lock().unwrap();
        *account = applied(account.clone(), changes);
        Ok(())
    }
    async fn inbox_aside(&self, _cid: u64) -> Result<Option<Vec<u8>>, Refusal> {
        Ok(self.aside.lock().unwrap().clone())
    }
    async fn put_inbox_aside(&self, _cid: u64, held: Option<Vec<u8>>) -> Result<(), Refusal> {
        self.writes()?;
        *self.aside.lock().unwrap() = held;
        Ok(())
    }
}

// Control: `adopt_keeping_inbox` running `adopt` alone (the replacement as it was) → this fails
// with "mine" and "mine too" gone.
#[tokio::test]
async fn what_waited_for_a_window_survives_a_stop_at_any_write() {
    let record = inbox(2, &[(0, BOB, 10, "known"), (1, BOB, 40, "the browser's")]);
    let mut stops = 0;
    loop {
        let store = Stops::default();
        *store.account.lock().unwrap() = inbox(
            3,
            &[
                (0, BOB, 10, "known"),
                (1, BOB, 20, "mine"),
                (2, CAROL, 30, "mine too"),
            ],
        );
        *store.writes_left.lock().unwrap() = stops;
        let whole = adopt_keeping_inbox(&store, ALICE, store.adopt(&record)).await;

        *store.writes_left.lock().unwrap() = usize::MAX;
        adopt_keeping_inbox(&store, ALICE, store.adopt(&record))
            .await
            .unwrap();

        assert_eq!(
            texts(&store.account.lock().unwrap()),
            [
                (BOB, "known"),
                (BOB, "mine"),
                (CAROL, "mine too"),
                (BOB, "the browser's")
            ]
            .map(|(p, t)| (p, t.to_string())),
            "after {stops} writes"
        );
        assert_eq!(
            *store.aside.lock().unwrap(),
            None,
            "nothing left aside after {stops} writes"
        );
        if whole.is_ok() {
            break;
        }
        stops += 1;
    }
    assert!(stops >= 3, "every write was stopped at: {stops}");
}

#[tokio::test]
async fn with_nothing_waiting_the_record_is_taken_as_it_is() {
    let record = inbox(1, &[(0, BOB, 10, "the browser's")]);
    let store = Stops::default();
    *store.writes_left.lock().unwrap() = 1;
    adopt_keeping_inbox(&store, ALICE, store.adopt(&record))
        .await
        .unwrap();
    assert_eq!(
        *store.account.lock().unwrap(),
        record,
        "one write: the record"
    );
}
