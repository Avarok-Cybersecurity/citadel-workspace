//! An agent that is connected and says nothing. Where the Plan says hold, nothing ends for it
//! (service_lasting_tests.rs). Where it says restore there is no kill switch: the tunnel a hung
//! agent left up would keep the machine's traffic, so it is put back once the silence has lasted.

use std::time::Duration;

use citadel_vpn::OnAgentGone::{Hold, Restore};
use citadel_vpn_helper_client::wire::{Request, Response, Why, SILENT_TUNNEL_ENDS_AFTER_SECS};

use crate::fake::World;
use crate::service_block_tests::*;
use crate::service_time::Gone;

const TOO_LONG: Duration = Duration::from_secs(SILENT_TUNNEL_ENDS_AFTER_SECS as u64);
/// `test_plan::apply`'s.
const NUMBER: u64 = 7;

/// A tunnel that is up without the kill switch, whose agent said its last word at `ASKED`.
fn up(world: &World) -> S {
    let mut s = start(world, 900);
    drop(s.handle(plan_request(Restore, false), true, 900));
    let heard = s.handle(Request::Alive, true, ASKED).response;
    assert_eq!(heard, Response::Heard);
    s
}

fn told(s: &mut S, now: u64) -> Option<(Why, u32)> {
    let ended = s.untold(None, now)?;
    assert_eq!(ended.tunnel, NUMBER);
    Some((ended.why, ended.secs_ago))
}

/// The silence is time awake, which the caller counts: the computer's clock says nothing of it.
#[test]
fn a_tunnel_is_put_back_once_its_agent_was_silent_for_too_long() {
    let world = World::new();
    let mut s = up(&world);
    let before = world.machine.borrow().clone();
    let almost = TOO_LONG - Duration::from_secs(1);
    for silent in [Duration::from_secs(30), almost] {
        assert!(!s.heard_nothing(silent, ASKED + DAY));
        s.tick(ASKED + DAY);
        assert_eq!(*world.machine.borrow(), before, "{silent:?}");
    }
    assert!(s.heard_nothing(TOO_LONG, ASKED + DAY));
    assert!(leaves(&world) && world.machine.borrow().devices.is_empty());
    assert!(!s.heard_nothing(TOO_LONG, ASKED + DAY), "said once");
    assert_eq!(told(&mut s, ASKED + DAY + 8), Some((Why::AgentSilent, 8)));
}

/// It is told in every greeting, over a restart too, until the agent says the person was told.
#[test]
fn that_end_is_told_until_it_was_heard() {
    let world = World::new();
    let mut s = up(&world);
    s.heard_nothing(TOO_LONG, ASKED);
    s.agent_gone(Gone::Closed);
    drop(s);
    let mut s = start(&world, ASKED + 10);
    let end = Some((Why::AgentSilent, 10));
    assert_eq!(told(&mut s, ASKED + 10), end, "over a restart");
    for (tunnel, left) in [(NUMBER + 1, end), (NUMBER, None)] {
        s.handle(Request::EndHeard { tunnel }, true, ASKED + 10);
        assert_eq!(told(&mut s, ASKED + 10), left, "heard of {tunnel}");
    }
}

/// Only a kill switch blocks with no tunnel, whatever its agent's setting for its own end.
#[test]
fn a_block_is_never_put_back_for_a_silence() {
    for gone in [Hold, Restore] {
        let world = World::new();
        let mut s = blocked_by_its_agent(&world, gone);
        assert!(!s.heard_nothing(TOO_LONG * 100, ASKED + DAY));
        assert!(!leaves(&world), "{gone:?}");
    }
}
