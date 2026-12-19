//! E1 and E2 at the merger (SWAP.md §2): whatever the interleaving of the two paths, wherever the
//! old path dies, whenever the wait's deadline passes and however small the hold, the session
//! reads every frame the sender sent, once, in order.
//!
//! The sender is modelled: frames `start+1..=start+n`, the old path carrying those up to its
//! boundary `B` (or fewer, when it dies), the new path carrying `B` first and the rest after it,
//! and, asked to rewind after `k`, a mark and then everything after `k` from its journal.
//!
//! Controls: switch as soon as the boundary is known, before the old path has carried up to it
//! → frames arrive out of order; deliver the new path's frames while rewinding, before the mark
//! → duplicates.

use super::{Cutover, Out};
use bytes::BytesMut;
use proptest::prelude::*;
use std::collections::VecDeque;

/// A new-path frame, as the merger's caller classifies it.
#[derive(Debug)]
enum NewFrame {
    Boundary(u64),
    Mark { after: u64 },
    Data(u64),
}

fn on_new(merger: &mut Cutover, next: NewFrame) -> Vec<Out> {
    match next {
        NewFrame::Boundary(b) => merger.boundary(b),
        NewFrame::Mark { after } => merger.mark(after),
        NewFrame::Data(n) => merger.new_frame(frame(n)),
    }
}

fn frame(n: u64) -> BytesMut {
    BytesMut::from(&n.to_be_bytes()[..])
}

fn number(frame: &BytesMut) -> u64 {
    u64::from_be_bytes(frame[..].try_into().unwrap())
}

#[derive(Debug)]
struct Run {
    start: u64,
    n: u64,
    boundary: u64,
    /// How many of the old path's frames arrive before it dies.
    old_carries: u64,
    /// Whether the receiver checked the boundary (a tampered one is never handed in).
    verified: bool,
    max_bytes: usize,
    /// Which path the next frame comes from: `true` the old one.
    schedule: Vec<bool>,
    /// The step at which the wait's deadline passes.
    deadline_at: usize,
}

fn play(run: &Run) -> Vec<u64> {
    let mut old: VecDeque<u64> = (run.start + 1..=run.start + run.old_carries).collect();
    let mut new: VecDeque<NewFrame> = VecDeque::new();
    if run.verified {
        new.push_back(NewFrame::Boundary(run.boundary));
    }
    new.extend((run.boundary + 1..=run.start + run.n).map(NewFrame::Data));
    let mut merger = Cutover::new(run.start, run.max_bytes);
    let mut read = Vec::new();
    let mut old_stopped = false;
    let mut step = 0usize;
    while !old.is_empty() || !new.is_empty() || !old_stopped {
        let from_old = run.schedule.get(step % run.schedule.len().max(1)).copied() != Some(false);
        let out = if step == run.deadline_at && !old_stopped {
            merger.old_stopped()
        } else if (from_old || new.is_empty()) && !old.is_empty() {
            merger.old_frame(frame(old.pop_front().unwrap()))
        } else if old.is_empty() && !old_stopped {
            old_stopped = true;
            merger.old_stopped()
        } else {
            on_new(&mut merger, new.pop_front().unwrap())
        };
        step += 1;
        for out in out {
            match out {
                Out::Deliver(frame) => read.push(number(&frame)),
                Out::Rewind { after } => {
                    new.push_back(NewFrame::Mark { after });
                    new.extend((after + 1..=run.start + run.n).map(NewFrame::Data));
                }
                Out::Fail(why) => panic!("the merger failed an honest sender: {why}"),
            }
        }
    }
    read
}

fn runs() -> impl Strategy<Value = Run> {
    (0u64..1000, 0u64..40)
        .prop_flat_map(|(start, n)| (Just(start), Just(n), 0..=n))
        .prop_flat_map(|(start, n, b)| {
            (
                Just(start),
                Just(n),
                Just(start + b),
                0..=b,
                any::<bool>(),
                8usize..400,
                proptest::collection::vec(any::<bool>(), 1..16),
                0usize..200,
            )
        })
        .prop_map(
            |(start, n, boundary, carried, verified, max_bytes, schedule, deadline_at)| Run {
                start,
                n,
                boundary,
                old_carries: carried,
                verified,
                max_bytes,
                schedule,
                deadline_at,
            },
        )
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(2000))]

    #[test]
    fn a_migrated_session_reads_every_frame_once_in_order(run in runs()) {
        let read = play(&run);
        let sent: Vec<u64> = (run.start + 1..=run.start + run.n).collect();
        prop_assert_eq!(read, sent);
    }
}

#[test]
fn the_old_path_whole_and_the_boundary_checked_needs_no_rewind() {
    let mut merger = Cutover::new(10, 1 << 20);
    assert!(merger.new_frame(frame(13)).is_empty());
    assert!(merger.boundary(12).is_empty());
    assert_eq!(merger.old_frame(frame(11)), vec![Out::Deliver(frame(11))]);
    assert_eq!(
        merger.old_frame(frame(12)),
        vec![Out::Deliver(frame(12)), Out::Deliver(frame(13))]
    );
    assert!(merger.switched());
    assert!(
        merger.old_stopped().is_empty(),
        "the old path's end after the switch"
    );
}

#[test]
fn a_boundary_that_comes_again_or_late_changes_nothing() {
    let mut merger = Cutover::new(5, 1 << 20);
    assert!(merger.boundary(5).is_empty());
    assert!(merger.switched());
    assert!(merger.boundary(5).is_empty());
    assert!(merger.boundary(1).is_empty());
    assert_eq!(merger.new_frame(frame(6)), vec![Out::Deliver(frame(6))]);
}

#[test]
fn an_unchecked_boundary_never_switches_and_the_deadline_rewinds() {
    let mut merger = Cutover::new(0, 1 << 20);
    assert_eq!(merger.old_frame(frame(1)), vec![Out::Deliver(frame(1))]);
    assert!(merger.new_frame(frame(3)).is_empty());
    assert_eq!(merger.old_stopped(), vec![Out::Rewind { after: 1 }]);
    assert!(merger.new_frame(frame(3)).is_empty(), "before the mark");
    assert!(merger.mark(1).is_empty());
    assert_eq!(merger.new_frame(frame(2)), vec![Out::Deliver(frame(2))]);
}

#[test]
fn a_boundary_behind_what_was_read_and_an_unasked_mark_fail() {
    let mut merger = Cutover::new(0, 1 << 20);
    let _ = merger.old_frame(frame(1));
    let _ = merger.old_frame(frame(2));
    assert!(matches!(merger.boundary(1)[..], [Out::Fail(_)]));
    let mut merger = Cutover::new(0, 1 << 20);
    assert!(matches!(merger.mark(0)[..], [Out::Fail(_)]));
}

#[test]
fn past_its_bound_the_hold_rewinds_instead_of_growing() {
    let mut merger = Cutover::new(0, 15);
    assert!(merger.new_frame(frame(2)).is_empty());
    assert_eq!(merger.new_frame(frame(3)), vec![Out::Rewind { after: 0 }]);
}
