//! A receiver takes fragments of its sender's current epoch only: a straggler from an ended run
//! is dropped before it reaches a partial frame, and a new run replaces the old one at once.

mod common;

use citadel_media::epoch::is_newer;
use citadel_media::{
    EpochAdmit, EpochLock, FragmentOut, FrameFlags, Packetizer, ReassembleOutcome, Reassembler,
    TrackId, TrackKind,
};
use common::{at, payload, CFG, T0};

fn datagram(f: &FragmentOut) -> Vec<u8> {
    let mut d = f.header.to_vec();
    d.extend_from_slice(&f.payload);
    d
}

/// One frame of `len` bytes from a sender running under `epoch`.
fn frame_of(epoch: u16, len: usize) -> Vec<Vec<u8>> {
    let mut p = Packetizer::new(CFG, epoch).unwrap();
    p.packetize(
        TrackId(0),
        TrackKind::Audio,
        0,
        FrameFlags::NONE,
        payload(len),
    )
    .unwrap()
    .map(|f| datagram(&f))
    .collect()
}

#[test]
fn newer_is_serial_arithmetic_across_the_wrap() {
    assert!(is_newer(2, 1));
    assert!(!is_newer(1, 2));
    assert!(!is_newer(5, 5));
    assert!(is_newer(0, u16::MAX));
    assert!(!is_newer(u16::MAX, 0));
}

#[test]
fn the_lock_takes_the_first_epoch_then_only_newer_ones() {
    let mut lock = EpochLock::default();
    assert_eq!(lock.admit(9), EpochAdmit::Current);
    assert_eq!(lock.admit(9), EpochAdmit::Current);
    assert_eq!(lock.admit(8), EpochAdmit::Older { current: 9 });
    assert_eq!(lock.admit(10), EpochAdmit::Newer { from: 9 });
    assert_eq!(lock.admit(9), EpochAdmit::Older { current: 10 });
    assert_eq!(lock.current(), Some(10));
}

#[test]
fn a_fragment_of_an_ended_run_is_dropped_unread() {
    let mut r = Reassembler::new(CFG).unwrap();
    let current = frame_of(4, 10);
    assert!(matches!(
        r.push(&current[0], T0),
        ReassembleOutcome::Complete(_)
    ));
    // The run before it, still in flight: same track, same sequence, a whole frame.
    let stale = frame_of(3, 10);
    assert_eq!(
        r.push(&stale[0], at(1)),
        ReassembleOutcome::StaleEpoch {
            epoch: 3,
            current: 4
        }
    );
    assert_eq!(r.epoch(), Some(4));
    assert_eq!(r.pending_count(), 0);
}

#[test]
fn a_new_run_replaces_the_partial_frames_of_the_old_one() {
    let mut r = Reassembler::new(CFG).unwrap();
    let old = frame_of(4, CFG.max_fragment_payload * 3);
    assert!(matches!(
        r.push(&old[0], T0),
        ReassembleOutcome::Partial { .. }
    ));
    assert_eq!(r.pending_count(), 1);
    // The sender starts over: its sequence is 0 again, under a newer epoch.
    let new = frame_of(5, 10);
    match r.push(&new[0], at(1)) {
        ReassembleOutcome::Complete(frame) => assert_eq!(frame.header.sequence, 0),
        other => panic!("expected the new run's frame, got {other:?}"),
    }
    assert_eq!(r.epoch(), Some(5));
    assert_eq!(
        r.pending_count(),
        0,
        "the old run's partial frame can never complete"
    );
    // The old run's remaining fragments are stragglers now.
    assert_eq!(
        r.push(&old[1], at(2)),
        ReassembleOutcome::StaleEpoch {
            epoch: 4,
            current: 5
        }
    );
}
