//! When a look is due and what it says (06 §6.7). A look starts programs; `asked` counts them.

use std::num::NonZeroU64;
use std::time::Duration;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::wire::{Request, Workspace, HELPER_PROTOCOL};

use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, World};
use crate::service::Service;
use crate::service_time::Gone;
use crate::test_plan::{apply, plan_with};

type S = Service<FakeOs, FakeJournal>;

fn start(world: &World) -> S {
    let engine = Engine::new(FakeOs::new(world), FakeJournal(world.clone()));
    let mut s = Service::start(engine, NonZeroU64::new(30).unwrap(), 900);
    let hello = Request::Hello {
        protocol: HELPER_PROTOCOL,
    };
    assert!(s.handle(hello, false, 900).greeted);
    s
}

fn up(world: &World) -> S {
    let mut s = start(world);
    let plan = apply(plan_with(OnAgentGone::Hold, false));
    drop(s.handle(Request::Apply(plan), true, 900));
    s
}

const HOLD: Request = Request::Hold {
    workspace: Workspace::There,
};

#[test]
fn with_the_vpn_off_nothing_is_asked_of_the_machine() {
    let world = World::new();
    let mut s = start(&world);
    assert_eq!(s.look_every(true), None);
    s.tick(1000);
    assert!(!s.engine.follow_network().unwrap());
    assert_eq!(world.asked.get(), 0);
    let mut s = up(&world);
    s.handle(Request::Stop, true, 1000);
    assert_eq!(s.look_every(true), None, "turned off again");
}

#[test]
fn a_tunnel_that_is_up_is_looked_after_and_the_table_read_once() {
    let world = World::new();
    let mut s = up(&world);
    // Also with its agent's connection not greeted yet: the routes are the helper's to keep.
    for greeted in [true, false] {
        assert_eq!(s.look_every(greeted), Some(Duration::from_secs(2)));
    }
    let before = world.asked.get();
    assert!(!s.look(), "nothing moved since the apply");
    assert_eq!(world.asked.get() - before, 2, "the defaults and the table");
    world.moved.set(true);
    assert!(s.look() && !s.look(), "said once");
}

#[test]
fn a_blocked_agent_is_told_of_a_new_network_and_an_absent_one_is_not_looked_for() {
    let world = World::new();
    let mut s = up(&world);
    s.handle(HOLD, true, 1000);
    assert_eq!(s.look_every(true), Some(Duration::from_secs(30)));
    let before = world.asked.get();
    assert!(!s.look());
    world.moved.set(true);
    assert!(s.look() && !s.look(), "said once");
    assert_eq!(world.asked.get() - before, 3, "the defaults alone");
    s.agent_gone(Gone::Closed, 1100);
    assert_eq!(s.look_every(false), None, "nobody to tell");
    assert!(s.look_every(true).is_some(), "an agent that is back");
}
