//! The merge of a Migrate's two paths, below the session (SWAP.md §2, as built): what the reader
//! is handed, in which order, from frames fed by hand. The session's own counting is not here:
//! these frames are never counted, so the merge starts from a ledger at 0.
//!
//! Controls: a cutover that switches as soon as it knows the boundary (`switch_if_due`) → the old
//! path's last frames are lost; a swap frame accepted without its binding compared (`read_swap`)
//! → another migrate's boundary switches the merge.

use super::*;
use crate::proto::link::reattach::session_keys::session_keys;
use crate::proto::link::reattach::v3::swap_frame::{
    read_swap, seal_swap, Read, SwapBinding, SwapFrame,
};
use crate::proto::outbound_sender::OutboundPacket;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_io::tokio;
use futures::channel::mpsc as path;
use futures::StreamExt;

type Feed = path::UnboundedSender<io::Result<BytesMut>>;
type Merged = MergedReader<StackedRatchet>;
type Sent = tokio::sync::mpsc::UnboundedReceiver<OutboundPacket>;
type Committing = tokio::sync::oneshot::Receiver<Result<(), String>>;
const BRIEFLY: Duration = Duration::from_millis(100);

fn binding(attempt: u64, from_client: bool) -> SwapBinding {
    SwapBinding {
        attempt,
        path_nonce: [3; 32],
        from_client,
    }
}

fn frame(tag: &str) -> io::Result<BytesMut> {
    Ok(BytesMut::from(tag.as_bytes()))
}

fn a_path() -> (Feed, Frames) {
    let (feed, frames) = path::unbounded();
    (feed, Box::pin(frames))
}

/// A client's merge reading `old`, and the feed of a new path handed to it, sealed for attempt 1;
/// the server's ratchet seals what the new path carries; the queue shows what the merge sends.
fn client_merge() -> (Merged, Feed, Feed, StackedRatchet, Sent, Committing) {
    let (client, server) = session_keys();
    let (old_feed, old) = a_path();
    let (new_feed, new) = a_path();
    let (queue, sent) = crate::proto::outbound_sender::unbounded();
    let policy = crate::proto::link::test_policy::policy();
    let link = MergeLink {
        clock: Arc::new(crate::proto::link::RuntimeClock::new()),
        seal_deadline: Duration::from_secs(60),
        drain_deadline: BRIEFLY,
        max_bytes: policy.journal.max_bytes,
        ledger: Arc::new(LinkLedger::new(policy.journal)),
        queue: OutboundPrimaryStreamSender::from(queue),
        is_client: true,
        arriving: Arc::default(),
    };
    let (merged, paths) = MergedReader::new(old, Some(link));
    let (committed, committing) = tokio::sync::oneshot::channel();
    let new_path = NewPath {
        frames: new,
        ratchet: client,
        attempt: 1,
        path_nonce: [3; 32],
        committed: Some(committed),
    };
    assert!(paths.send(new_path).is_ok());
    (merged, old_feed, new_feed, server, sent, committing)
}

fn sealed(server: &StackedRatchet, attempt: u64, swap: SwapFrame) -> io::Result<BytesMut> {
    let raw = seal_swap(server, &binding(attempt, false), swap).unwrap();
    Ok(BytesMut::from(&raw[..]))
}

async fn next(merged: &mut Merged) -> String {
    let taken = tokio::time::timeout(Duration::from_secs(10), merged.next()).await;
    let taken = taken
        .expect("the merge handed nothing on")
        .expect("the merge ended");
    String::from_utf8(taken.expect("the merge failed").to_vec()).unwrap()
}

async fn nothing_yet(merged: &mut Merged) {
    let taken = tokio::time::timeout(BRIEFLY, merged.next()).await;
    assert!(taken.is_err(), "the merge handed on {taken:?}");
}

#[tokio::test]
async fn the_new_path_waits_until_the_old_one_reached_its_boundary() {
    let (mut merged, old, new, server, _sent, mut committing) = client_merge();
    for sent in [frame("o0"), frame("o1")] {
        old.unbounded_send(sent).unwrap();
    }
    new.unbounded_send(sealed(&server, 1, SwapFrame::Cutover { sent: 3 }))
        .unwrap();
    new.unbounded_send(frame("n0")).unwrap();
    assert_eq!(
        (next(&mut merged).await, next(&mut merged).await),
        ("o0".into(), "o1".into())
    );
    nothing_yet(&mut merged).await;
    let told = committing.try_recv();
    assert_eq!(told, Ok(Ok(())), "the server's boundary told no commit");
    old.unbounded_send(frame("o2")).unwrap();
    assert_eq!(next(&mut merged).await, "o2");
    assert_eq!(next(&mut merged).await, "n0");
    new.unbounded_send(frame("n1")).unwrap();
    assert_eq!(next(&mut merged).await, "n1");
}

#[tokio::test]
async fn a_boundary_that_does_not_open_for_this_migrate_is_never_used() {
    let (mut merged, old, new, server, _sent, mut committing) = client_merge();
    new.unbounded_send(sealed(&server, 2, SwapFrame::Cutover { sent: 1 }))
        .unwrap();
    new.unbounded_send(frame("n0")).unwrap();
    old.unbounded_send(frame("o0")).unwrap();
    assert_eq!(next(&mut merged).await, "o0");
    nothing_yet(&mut merged).await;
    let told = committing.try_recv();
    assert!(told.is_err(), "a frame that did not open told a commit");
}

#[tokio::test]
async fn an_old_path_that_ends_short_is_rewound_behind_a_mark() {
    let (mut merged, old, new, server, mut sent, _committing) = client_merge();
    old.unbounded_send(frame("o0")).unwrap();
    drop(old);
    new.unbounded_send(sealed(&server, 1, SwapFrame::Cutover { sent: 3 }))
        .unwrap();
    new.unbounded_send(frame("n0")).unwrap();
    assert_eq!(next(&mut merged).await, "o0");
    nothing_yet(&mut merged).await;
    let asked = sent.try_recv().expect("no rewind was asked for");
    let OutboundPacket::Raw(asked) = asked else {
        panic!("a rewind goes raw");
    };
    assert_eq!(
        read_swap(&server, &binding(1, true), &asked),
        Read::Swap(SwapFrame::Rewind { after: 1 })
    );
    new.unbounded_send(sealed(&server, 1, SwapFrame::Mark { after: 1 }))
        .unwrap();
    for resent in ["o1", "o2", "n0"] {
        new.unbounded_send(frame(resent)).unwrap();
    }
    for resent in ["o1", "o2", "n0"] {
        assert_eq!(next(&mut merged).await, resent);
    }
}
