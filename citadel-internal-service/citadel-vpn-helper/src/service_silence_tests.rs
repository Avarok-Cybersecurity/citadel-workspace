//! An agent that says nothing while its tunnel is up. Where the Plan says hold, the tunnel's time
//! counts from the last word, as a block's does (service_time_tests.rs), and only the workspace
//! being there ends that clock; it is in the journal, so it outlives the helper.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::time::Duration;

use citadel_vpn::OnAgentGone::{self, Hold, Restore};
use citadel_vpn_helper_client::wire::{Response, Why, Workspace};

use crate::core::journal::{Journal, State};
use crate::fake::World;
use crate::service_block_tests::*;
use crate::service_time::Gone;
use crate::service_time_tests::{alive, away, heard, told, SILENT};
use crate::test_plan::plan_with;

/// A tunnel that is up, whose agent said its last word at `ASKED`.
fn up(world: &World, gone: OnAgentGone) -> S {
    let mut s = start(world, 900);
    drop(s.handle(plan_request(gone, false), true, 900));
    assert_eq!(alive(&mut s, Workspace::There, ASKED), heard(None));
    s
}

/// The same, with its clock begun.
fn silent(world: &World) -> S {
    let mut s = up(world, Hold);
    assert!(!s.heard_nothing(SILENT, ASKED + 30));
    s
}

fn is_up(world: &World) -> bool {
    !world.machine.borrow().devices.is_empty()
}

fn written(world: &World) -> Option<(u64, Why)> {
    let journal = world.journal.borrow().clone().expect("a journal");
    Journal::decode(&journal).unwrap().clock()
}

#[test]
fn a_tunnel_ends_when_its_time_since_the_last_word_is_up() {
    let world = World::new();
    let mut s = up(&world, Hold);
    let before = world.machine.borrow().clone();
    assert!(!s.heard_nothing(SILENT - Duration::from_secs(1), ASKED + 29));
    assert_eq!(written(&world), None, "not silent yet");
    assert!(!s.heard_nothing(SILENT, ASKED + 30));
    assert_eq!(written(&world), Some((ASKED, Why::AgentSilent)));
    assert!(!s.heard_nothing(Duration::from_secs(90), ASKED + 90));
    assert!(!s.tick(ASKED + LIMIT - 1));
    assert_eq!(*world.machine.borrow(), before, "the tunnel is as it was");
    assert!(s.tick(ASKED + LIMIT), "said once");
    assert!(leaves(&world) && !is_up(&world));
    assert!(!s.tick(ASKED + LIMIT));
    assert_eq!(told(&mut s, ASKED + LIMIT + 8), Some((Why::AgentSilent, 8)));
}

/// The silence is time awake, and the clock is the time of day: a machine that slept before the
/// clock began starts it later, one that sleeps after goes on counting.
#[test]
fn sleep_is_no_silence_but_counts_once_the_clock_runs() {
    let world = World::new();
    let mut s = up(&world, Hold);
    assert!(!s.heard_nothing(SILENT - Duration::from_secs(1), ASKED + 5_000));
    assert!(!s.heard_nothing(SILENT, ASKED + 5_001));
    assert_eq!(written(&world), Some((ASKED + 4_971, Why::AgentSilent)));
    assert!(!s.tick(ASKED + 5_001) && is_up(&world));
    let awake = SILENT + Duration::from_secs(1);
    assert!(!s.heard_nothing(awake, ASKED + 9_000));
    assert!(s.tick(ASKED + 9_000) && !is_up(&world));
}

#[test]
fn a_word_ends_the_clock_only_if_the_workspace_is_there() {
    let world = World::new();
    let mut s = silent(&world);
    assert_eq!(alive(&mut s, Workspace::There, ASKED + 31), heard(None));
    assert_eq!(written(&world), None);
    assert!(!s.tick(ASKED + 10 * LIMIT));
    assert!(is_up(&world), "there: it goes on");

    let world = World::new();
    let mut s = silent(&world);
    for at in [31, 36, 200] {
        assert_eq!(alive(&mut s, away(0), ASKED + at), heard(None));
        assert_eq!(written(&world), Some((ASKED, Why::AgentSilent)), "{at}");
    }
    assert!(!s.tick(ASKED + LIMIT - 1) && is_up(&world));
    assert!(s.tick(ASKED + LIMIT) && !is_up(&world), "away: it ran on");
}

/// Whatever becomes of the tunnel, a clock that runs keeps its start.
#[test]
fn a_block_that_follows_the_tunnel_has_what_its_clock_had_left() {
    let becomes: [(&str, Does); 4] = [
        ("its agent blocks", |s| {
            drop(s.handle(AWAY, true, ASKED + 100))
        }),
        ("its agent went", |s| {
            s.agent_gone(Gone::Closed, ASKED + 100)
        }),
        ("unreadable", |s| {
            s.agent_gone(Gone::Unreadable, ASKED + 100)
        }),
        ("helper restarted", |_| {}),
    ];
    for (how, happens) in becomes {
        let world = World::new();
        let mut s = silent(&world);
        happens(&mut s);
        drop(s);
        let mut s = start(&world, ASKED + 120);
        assert!(!leaves(&world) && !is_up(&world), "{how}");
        let left = Some(Duration::from_secs(LIMIT - 120));
        assert_eq!(s.engine.hold_left(ASKED + 120), left, "{how}");
        assert!(!s.tick(ASKED + LIMIT - 1), "{how}");
        assert!(s.tick(ASKED + LIMIT) && leaves(&world), "{how}");
        let end = Some((Why::AgentSilent, 0));
        assert_eq!(told(&mut s, ASKED + LIMIT), end, "{how}");
    }
}

/// The helper restarts while a block's clock runs: its start and its reason are the same after.
#[test]
fn a_restart_keeps_a_blocks_clock_and_its_reason() {
    let begins: [(Why, Does); 3] = [
        (Why::WorkspaceAway, |s| drop(s.handle(AWAY, true, ASKED))),
        (Why::AgentSilent, |s| {
            s.heard_nothing(SILENT, ASKED + 30);
        }),
        (Why::AgentGone, |s| s.agent_gone(Gone::Closed, ASKED)),
    ];
    for (why, begin) in begins {
        for back in [ASKED + 100, ASKED + LIMIT] {
            let world = World::new();
            let mut s = blocked_by_its_agent(&world, Hold);
            begin(&mut s);
            assert_eq!(written(&world), Some((ASKED, why)));
            drop(s);
            let mut s = start(&world, back);
            s.tick(ASKED + LIMIT - 1);
            assert_eq!(leaves(&world), back == ASKED + LIMIT, "{why:?}");
            s.tick(ASKED + LIMIT);
            assert!(leaves(&world), "{why:?}");
            assert_eq!(told(&mut s, ASKED + LIMIT), Some((why, 0)));
        }
    }
}

/// Over a restart that comes after the time was up, nothing is held again.
#[test]
fn a_restart_after_the_time_of_a_silent_agents_tunnel_puts_everything_back() {
    let world = World::new();
    drop(silent(&world));
    let mut s = start(&world, ASKED + LIMIT);
    assert!(leaves(&world) && !is_up(&world));
    let end = Some((Why::AgentSilent, 0));
    assert_eq!(told(&mut s, ASKED + LIMIT), end);
}

/// The helper dies anywhere in the Plan that was to replace the tunnel.
#[test]
fn a_helper_killed_while_replacing_a_silent_agents_tunnel_keeps_its_clock() {
    let mut kept = 0;
    for changes in 0..60 {
        let world = World::new();
        let mut s = silent(&world);
        world.budget.set(Some(changes));
        let died = catch_unwind(AssertUnwindSafe(|| {
            drop(s.handle(plan_request(Hold, true), true, ASKED + 100));
        }))
        .is_err();
        world.budget.set(None);
        let journal = world.journal.borrow().clone().expect("a journal");
        let journal = Journal::decode(&journal).unwrap();
        if !died || (journal.state == State::Up && journal.apply.plan == plan_with(Hold, true)) {
            assert_eq!(journal.clock(), None, "the new tunnel has none");
            break;
        }
        kept += 1;
        let mut s = start(&world, ASKED + 120);
        assert!(!leaves(&world), "killed at {changes}");
        s.tick(ASKED + LIMIT - 1);
        assert!(!leaves(&world), "killed at {changes}");
        s.tick(ASKED + LIMIT);
        assert!(leaves(&world), "killed at {changes}");
    }
    assert!(
        (6..60).contains(&kept),
        "the apply has many changes: {kept}"
    );
}

/// A new Plan ends the clock. If it fails, the block's time counts from when the workspace went
/// away, not from the report that says so: changing Plans makes no block last longer.
#[test]
fn a_plan_that_fails_does_not_give_a_workspace_that_is_away_more_time() {
    let failed = |world: &World| {
        let mut s = silent(world);
        *world.fail_on.borrow_mut() = Some("add_route");
        let answer = s.handle(plan_request(Hold, true), true, ASKED + 100);
        assert!(matches!(answer.response, Response::Refused(_)));
        *world.fail_on.borrow_mut() = None;
        assert_eq!(written(world), None);
        assert!(!leaves(world) && !is_up(world), "a block");
        s
    };
    let world = World::new();
    let mut s = failed(&world);
    let went = ASKED - 20;
    let report = alive(&mut s, away(125), ASKED + 105);
    assert_eq!(report, heard(Some(LIMIT - 125)));
    assert_eq!(written(&world), Some((went, Why::WorkspaceAway)));
    assert!(!s.tick(went + LIMIT - 1) && !leaves(&world));
    assert!(s.tick(went + LIMIT) && leaves(&world));

    let world = World::new();
    let mut s = failed(&world);
    let report = alive(&mut s, Workspace::There, ASKED + 105);
    assert_eq!(report, heard(None));
    assert!(!s.tick(ASKED + 10 * LIMIT));
    assert!(!leaves(&world), "only the VPN's server is out of reach");
}

/// A Plan that says restore is no kill switch: any word clears the silence, and the silence itself
/// has to last the whole limit.
#[test]
fn without_the_kill_switch_a_tunnel_stays_until_the_silence_has_lasted_the_whole_limit() {
    let world = World::new();
    let mut s = up(&world, Restore);
    let before = world.machine.borrow().clone();
    assert!(!s.heard_nothing(SILENT, ASKED + 30));
    assert_eq!(written(&world), None);
    assert_eq!(alive(&mut s, away(5), ASKED + 32), heard(None));
    assert!(!s.heard_nothing(Duration::from_secs(LIMIT - 1), ASKED + 331));
    assert_eq!(*world.machine.borrow(), before);
    assert!(s.heard_nothing(Duration::from_secs(LIMIT), ASKED + 332));
    assert!(leaves(&world) && !is_up(&world));
    let end = Some((Why::AgentSilent, 8));
    assert_eq!(told(&mut s, ASKED + 340), end);
}
