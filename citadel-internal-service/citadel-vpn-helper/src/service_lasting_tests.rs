//! How long blocking lasts (24 §24.1): until the VPN is back or the person turns it off. No time
//! ends it, whatever the agent, the helper, the workspace or the computer's clock do.

use std::time::Duration;

use citadel_vpn::OnAgentGone::{self, Hold, Restore};
use citadel_vpn_helper_client::wire::{Request, Response};

use crate::fake::World;
use crate::service_block_tests::*;
use crate::service_time::Gone;

/// A tunnel that is up.
fn up(world: &World, gone: OnAgentGone) -> S {
    let mut s = start(world, 900);
    drop(s.handle(plan_request(gone, false), true, 900));
    s
}

/// Blocking a second, a day and a year later, and over the restart of the helper that follows.
fn lasts(world: &World, mut s: S, what: &str) {
    for later in [1, DAY, 365 * DAY] {
        s.tick(ASKED + later);
        assert!(!leaves(world), "{what}: {later}s later");
        drop(s);
        s = start(world, ASKED + later + 1);
        assert!(!leaves(world), "{what}: restarted {later}s later");
    }
    assert_eq!(s.untold(None, ASKED + DAY), None, "{what}: nothing ended");
    let off = s.handle(Request::Stop, false, ASKED + DAY).response;
    assert_eq!(off, Response::Stopped, "{what}");
    assert!(leaves(world), "{what}: turned off");
    drop(s);
    let s = start(world, ASKED + 2 * DAY);
    assert!(leaves(world), "{what}: off stays off");
    drop(s);
}

#[test]
fn blocking_lasts_after_its_agent_went() {
    let world = World::new();
    let mut s = up(&world, Hold);
    s.agent_gone(Gone::Closed);
    lasts(&world, s, "from a tunnel");

    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Hold);
    s.agent_gone(Gone::Closed);
    lasts(&world, s, "from a block");
}

#[test]
fn blocking_lasts_while_its_agent_says_nothing() {
    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Hold);
    for silent in [30, 600, DAY] {
        assert!(!s.heard_nothing(Duration::from_secs(silent), ASKED + silent));
        s.tick(ASKED + silent);
        assert!(!leaves(&world), "silent for {silent}s");
    }
    lasts(&world, s, "a silent agent's block");

    let world = World::new();
    let mut s = up(&world, Hold);
    let before = world.machine.borrow().clone();
    for silent in [30, 600, DAY] {
        assert!(!s.heard_nothing(Duration::from_secs(silent), ASKED + silent));
        s.tick(ASKED + silent);
        assert_eq!(*world.machine.borrow(), before, "the tunnel stays up");
    }
}

/// Its agent died with the helper or will be back: neither is a reason to open the network, whatever
/// that agent's own setting for its end.
#[test]
fn blocking_lasts_over_a_restart_of_the_helper_whatever_the_setting() {
    for gone in [Hold, Restore] {
        let world = World::new();
        drop(blocked_by_its_agent(&world, gone));
        let s = start(&world, ASKED);
        lasts(&world, s, &format!("{gone:?}"));
    }
}

#[test]
fn a_clock_that_goes_back_ends_nothing() {
    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Hold);
    s.agent_gone(Gone::Closed);
    s.tick(5);
    assert!(!leaves(&world));
    drop(s);
    let mut s = start(&world, 0);
    s.tick(1);
    assert!(!leaves(&world), "also over a restart");
    lasts(&world, s, "a clock that went back");
}

/// Changing servers with the kill switch on: a Plan that fails over a tunnel that was up leaves a
/// block, also after its agent went.
#[test]
fn blocking_lasts_when_the_plan_that_replaces_a_tunnel_fails() {
    let world = World::new();
    let mut s = up(&world, Hold);
    *world.fail_on.borrow_mut() = Some("add_route");
    let failed = s.handle(plan_request(Hold, true), true, ASKED);
    assert!(matches!(failed.response, Response::Refused(_)));
    *world.fail_on.borrow_mut() = None;
    s.tick(ASKED + DAY);
    assert!(!leaves(&world));
    s.agent_gone(Gone::Closed);
    lasts(&world, s, "a failed change");
}
