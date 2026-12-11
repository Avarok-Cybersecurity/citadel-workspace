//! A connection that ends straight after it opens. Its `PeerUp` and `PeerLost` come down the
//! signal channel, the dial's answer down the effects channel, and the shell takes whichever
//! is ready: three CI runs saw the loss land before the answer, the peer read connected with
//! no connection under it, and nothing redialled it for minutes.

use super::super::types::{Command, DialOutcome, Input};
use super::tests::{core, secs, tick, PEER};
use super::tests_peers::{dials, QUIET};
use super::Core;
use crate::kernel::reconnect::instance::Instance;
use citadel_internal_service_types::P2pPathReport;
use citadel_sdk::prelude::Ticket;

const FIRST: Instance = Ticket(71);
const SECOND: Instance = Ticket(72);

/// A peer with messages queued for it: dialled at once.
fn wanted(core: &mut Core) {
    let dialled = core.step(Input::Backlog {
        peer: PEER,
        pending: 1,
    });
    assert_eq!(dials(&dialled), 1, "{dialled:?}");
}

fn up(core: &mut Core, at: u64, link: Instance) -> Vec<Command> {
    core.step(Input::PeerUp {
        now: secs(at),
        peer: PEER,
        path: P2pPathReport::ServerRelay,
        link: Some(link),
    })
}

fn lost(core: &mut Core, at: u64, link: Instance) -> Vec<Command> {
    core.step(Input::PeerLost {
        now: secs(at),
        peer: PEER,
        link: Some(link),
    })
}

fn answered(core: &mut Core, at: u64) -> Vec<Command> {
    core.step(Input::DialResult {
        now: secs(at),
        peer: PEER,
        outcome: DialOutcome::Connected,
    })
}

/// Dials issued from `from` to `to` seconds, a tick a second.
fn dials_between(core: &mut Core, from: u64, to: u64) -> usize {
    (from..to).map(|at| dials(&tick(core, at))).sum()
}

#[test]
fn a_dial_answered_after_its_connection_ended_does_not_read_connected() {
    let mut core = core(QUIET);
    wanted(&mut core);
    up(&mut core, 2, FIRST);
    lost(&mut core, 2, FIRST);
    answered(&mut core, 2);
    assert_eq!(
        dials_between(&mut core, 3, 300),
        1,
        "the stale answer left the peer connected with nothing under it"
    );
}

#[test]
fn a_loss_heard_before_its_connection_came_up_is_redialled() {
    let mut core = core(QUIET);
    wanted(&mut core);
    lost(&mut core, 2, FIRST);
    assert!(
        up(&mut core, 2, FIRST).is_empty(),
        "an ended connection is not restored"
    );
    answered(&mut core, 2);
    assert_eq!(dials_between(&mut core, 3, 300), 1);
}

#[test]
fn an_accepted_connection_that_ended_before_it_was_heard_up_is_redialled() {
    let mut core = core(QUIET);
    wanted(&mut core);
    core.step(Input::DialResult {
        now: secs(1),
        peer: PEER,
        outcome: DialOutcome::Failed,
    });
    // The peer's own dial, accepted here: no dial of ours is out.
    lost(&mut core, 5, FIRST);
    up(&mut core, 5, FIRST);
    assert_eq!(dials_between(&mut core, 6, 300), 1);
}

#[test]
fn a_late_answer_does_not_hide_a_newer_connection() {
    let mut core = core(QUIET);
    wanted(&mut core);
    up(&mut core, 2, FIRST);
    lost(&mut core, 2, FIRST);
    up(&mut core, 3, SECOND);
    answered(&mut core, 3);
    assert_eq!(dials_between(&mut core, 4, 300), 0, "SECOND is live");
    // And the late report of FIRST coming up changes nothing.
    assert_eq!(dials(&up(&mut core, 300, FIRST)), 0);
    let at_once = dials(&lost(&mut core, 301, SECOND));
    assert_eq!(
        at_once + dials_between(&mut core, 302, 600),
        1,
        "SECOND's end is an end"
    );
}

#[test]
fn an_answer_ahead_of_its_connections_report_is_still_that_connection() {
    let mut core = core(QUIET);
    wanted(&mut core);
    answered(&mut core, 2);
    up(&mut core, 2, FIRST);
    assert_eq!(dials_between(&mut core, 3, 300), 0);
    let at_once = dials(&lost(&mut core, 300, FIRST));
    assert_eq!(at_once + dials_between(&mut core, 301, 600), 1);
}
