//! A link's end is locked last (`swap::answer_held`). A send holds the session's state while it
//! asks whether the link resumes by proof (`StateContainerInner::journal_for`), which locks the
//! end; admission reads the link's ratchets from that same state. Read under the end's lock, the
//! two deadlocked: the responder of a direct route's join never answered, the frames its session
//! was sending stalled with it (a rekey round's, in the park tests), and once every worker had
//! blocked, the whole runtime stopped.

use super::fixture::{paired, path, T0};
use super::swap::{admitting, answer_held, open_path};
use crate::proto::link::p2p::resume::Held;
use crate::proto::link::reattach::v3::wire::ResumeRefusal;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::state_container::test_support::state_container;
use std::sync::mpsc::channel;
use std::time::Duration;

/// A hang guard, not a latency bound: both sides finish at once unless they deadlock.
const FINISHES_WITHIN: Duration = Duration::from_secs(10);

/// The interleaving is forced, not timed: admission holds the end while a send takes the
/// session's state and asks for the end. Admission then reads the ratchets, and finishes only
/// if it read them before it locked the end.
#[test]
fn an_admission_racing_a_send_on_its_link_finishes() {
    let runtime = citadel_io::tokio::runtime::Runtime::new().unwrap();
    let state = runtime.block_on(state_container(false, 0));
    let (ends, mut initiator, responder) = paired();
    let frame = open_path(&mut initiator, &ends.initiator.0, None, path(1)).unwrap();
    let cell = P2pPathCell::server_relayed();
    cell.move_slot().hold_resumption(responder);

    let (end_locked, wait_end_locked) = channel();
    let (state_held, wait_state_held) = channel::<()>();
    *admitting::HOOK.lock().unwrap() = Some(Box::new(move || {
        end_locked.send(()).unwrap();
        wait_state_held.recv().unwrap();
    }));

    let (done, finished) = channel();
    let admitting = {
        let (cell, done) = (cell.clone(), done.clone());
        let held = Held {
            peer_cid: 1,
            state: state.clone(),
        };
        std::thread::spawn(move || {
            let answered = answer_held(
                cell.move_slot(),
                &frame,
                None,
                T0,
                &held,
                0,
                [1; 32],
                [2; 32],
            );
            done.send(answered.map(|a| a.err())).unwrap();
        })
    };
    let sending = std::thread::spawn(move || {
        wait_end_locked.recv().unwrap();
        let state = inner_state!(state);
        state_held.send(()).unwrap();
        let resumes = cell.resumes_by_proof();
        drop(state);
        assert!(resumes);
        done.send(None).unwrap();
    });

    let mut answered = None;
    for _ in 0..2 {
        match finished.recv_timeout(FINISHES_WITHIN) {
            Ok(Some(refusal)) => answered = Some(refusal),
            Ok(None) => {}
            Err(_) => panic!("admission and a send on its link deadlocked"),
        }
    }
    admitting.join().unwrap();
    sending.join().unwrap();
    // This state holds no ratchet for the link: admission ran, and refused for that alone.
    assert_eq!(answered, Some(Some(ResumeRefusal::OutsideWindow)));
}
