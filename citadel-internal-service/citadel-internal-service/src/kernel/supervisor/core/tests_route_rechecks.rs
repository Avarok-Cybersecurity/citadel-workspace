//! After a change of the network its routes are read again a few times, then left alone.

use super::super::policy::SupervisorPolicy;
use super::super::types::{Command, Input, LinkStatus, Millis};
use super::tests::{core, secs, tick, TEST_POLICY};
use std::time::Duration;

const POLICY: SupervisorPolicy = SupervisorPolicy {
    route_rechecks: &[Duration::from_secs(1), Duration::from_secs(3)],
    ..TEST_POLICY
};

fn rebinds(commands: &[Command]) -> usize {
    commands
        .iter()
        .filter(|c| matches!(c, Command::RebindTransports))
        .count()
}

#[test]
fn a_change_is_read_at_once_then_at_each_recheck_and_no_more() {
    let mut core = core(POLICY);
    assert_eq!(
        rebinds(&core.step(Input::NetworkChanged { now: secs(1) })),
        1
    );
    assert_eq!(core.next_wake(), Some(secs(2)));
    assert_eq!(rebinds(&core.step(Input::Tick { now: Millis(1999) })), 0);
    assert_eq!(rebinds(&tick(&mut core, 2)), 1);
    assert_eq!(core.next_wake(), Some(secs(4)));
    assert_eq!(rebinds(&tick(&mut core, 4)), 1);
    assert_eq!(rebinds(&tick(&mut core, 14)), 0);
}

#[test]
fn a_second_change_starts_the_rechecks_over() {
    let mut core = core(POLICY);
    core.step(Input::NetworkChanged { now: secs(1) });
    tick(&mut core, 2);
    core.step(Input::NetworkChanged { now: secs(3) });
    assert_eq!(core.next_wake(), Some(secs(4)));
}

#[test]
fn a_link_that_is_healing_still_has_its_routes_read() {
    let mut core = core(POLICY);
    core.step(Input::ServerLink {
        now: secs(1),
        state: LinkStatus::Reconnecting,
    });
    core.step(Input::NetworkChanged { now: secs(1) });
    assert_eq!(core.next_wake(), Some(secs(2)));
    assert_eq!(rebinds(&tick(&mut core, 2)), 1);
}

#[test]
fn an_ended_link_wakes_for_nothing() {
    let mut core = core(POLICY);
    core.step(Input::NetworkChanged { now: secs(1) });
    core.step(Input::ServerLink {
        now: secs(1),
        state: LinkStatus::Ended,
    });
    assert_eq!(core.next_wake(), None);
}
