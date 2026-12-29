//! The agent ends a peer's connection and dials it anew itself (a call that needs a datagram
//! path, requests/media/redial.rs). The core counts that dial as its own: it makes none beside
//! it, and follows one that failed.

use super::super::types::{Command, DialOutcome, Input, SupervisorEvent};
use super::tests::{core, secs, tick, PEER};
use super::tests_peers::{dials, up, QUIET};
use super::Core;
use citadel_internal_service_types::P2pPathReport;

fn redialling(core: &mut Core, at: u64) -> Vec<Command> {
    core.step(Input::PeerRedialling {
        now: secs(at),
        peer: PEER,
        link: None,
    })
}

fn answered(core: &mut Core, at: u64, outcome: DialOutcome) -> Vec<Command> {
    core.step(Input::DialResult {
        now: secs(at),
        peer: PEER,
        outcome,
    })
}

#[test]
fn a_redial_under_way_is_not_doubled_and_its_failure_is_dialled_again_within_the_backoff() {
    let mut core = core(QUIET);
    up(&mut core, 1, P2pPathReport::ServerRelay);
    let begun = redialling(&mut core, 100);
    assert_eq!(
        begun,
        vec![Command::Report(SupervisorEvent::PeerDialing {
            peer_cid: PEER
        })]
    );
    assert_eq!(dials(&tick(&mut core, 120)), 0, "one dial at a time");
    assert_eq!(dials(&answered(&mut core, 121, DialOutcome::Failed)), 0);
    assert_eq!(dials(&tick(&mut core, 122)), 1, "the first backoff is 1 s");
}

#[test]
fn a_redial_that_connects_restores_the_peer_and_nothing_more_is_dialled() {
    let mut core = core(QUIET);
    up(&mut core, 1, P2pPathReport::ServerRelay);
    redialling(&mut core, 100);
    let restored = answered(&mut core, 103, DialOutcome::Connected);
    assert!(
        restored
            .iter()
            .any(|c| matches!(c, Command::Report(SupervisorEvent::PeerRestored { .. }))),
        "{restored:?}"
    );
    assert_eq!(dials(&tick(&mut core, 400)), 0);
}

/// A contact the person released while the agent was dialling is not healed.
#[test]
fn a_release_during_the_redial_outlives_its_failure() {
    let mut core = core(QUIET);
    up(&mut core, 1, P2pPathReport::ServerRelay);
    redialling(&mut core, 100);
    core.step(Input::PeerReleased {
        now: secs(101),
        peer: PEER,
    });
    answered(&mut core, 102, DialOutcome::Failed);
    assert_eq!(dials(&tick(&mut core, 400)), 0);
}
