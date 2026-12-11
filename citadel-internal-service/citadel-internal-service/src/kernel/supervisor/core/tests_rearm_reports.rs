//! Each re-arm of a relayed peer's direct-route campaign is reported to the windows as a
//! numbered attempt with the wait until the next, and the peer leaving the relay is reported
//! restored.

use super::super::types::{Command, Input, SupervisorEvent};
use super::tests::{core, secs, PEER, TEST_POLICY};
use super::Core;
use citadel_internal_service_types::P2pPathReport;
use std::time::Duration;

fn reports(commands: Vec<Command>) -> Vec<SupervisorEvent> {
    commands
        .into_iter()
        .filter_map(|c| match c {
            Command::Report(event) => Some(event),
            _ => None,
        })
        .collect()
}

fn retry(attempt: u32, next_secs: u64) -> SupervisorEvent {
    SupervisorEvent::PathRetry {
        peer_cid: PEER,
        attempt,
        next_in: Duration::from_secs(next_secs),
    }
}

fn relayed() -> Core {
    let mut core = core(TEST_POLICY);
    let up = core.step(Input::PeerUp {
        now: secs(0),
        peer: PEER,
        path: P2pPathReport::ServerRelay,
        link: None,
    });
    assert!(reports(up).is_empty(), "a first connection is not news");
    core
}

#[test]
fn an_idle_relayed_peer_reports_each_slow_rearm() {
    let mut core = relayed();
    assert_eq!(
        reports(core.step(Input::Tick { now: secs(900) })),
        vec![retry(1, 900)]
    );
    assert_eq!(
        reports(core.step(Input::Tick { now: secs(1800) })),
        vec![retry(2, 900)]
    );
}

#[test]
fn a_peer_in_use_reports_its_faster_backoff() {
    let mut core = relayed();
    core.step(Input::Interest {
        peer: PEER,
        until: secs(3600),
    });
    assert_eq!(
        reports(core.step(Input::Tick { now: secs(5) })),
        vec![retry(1, 10)]
    );
    assert_eq!(
        reports(core.step(Input::Tick { now: secs(15) })),
        vec![retry(2, 20)]
    );
}

#[test]
fn leaving_the_relay_after_a_reported_rearm_is_reported_and_counting_starts_over() {
    let mut core = relayed();
    core.step(Input::Tick { now: secs(900) });
    let direct = core.step(Input::PeerPath {
        now: secs(950),
        peer: PEER,
        path: P2pPathReport::Direct,
    });
    assert_eq!(
        reports(direct),
        vec![SupervisorEvent::PeerRestored {
            peer_cid: PEER,
            path: P2pPathReport::Direct,
        }]
    );
    core.step(Input::PeerPath {
        now: secs(1000),
        peer: PEER,
        path: P2pPathReport::ServerRelay,
    });
    assert_eq!(
        reports(core.step(Input::Tick { now: secs(1900) })),
        vec![retry(1, 900)]
    );
}
