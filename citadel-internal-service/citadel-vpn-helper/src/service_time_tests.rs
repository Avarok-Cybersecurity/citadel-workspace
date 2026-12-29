//! A block's clock while its agent is connected (06 §6.5): it runs from when the workspace went
//! away or the agent fell silent, ends the block by itself, and nothing unknown ends it sooner.

use std::time::Duration;

use citadel_vpn::OnAgentGone::{Hold, Restore};
use citadel_vpn_helper_client::wire::{
    Refusal, Request, Response, Why, Workspace, SILENT_AFTER_SECS,
};

use crate::fake::World;
use crate::service_block_tests::*;
use crate::service_time::Gone;
use crate::test_plan::{apply, plan_with};

pub(crate) const SILENT: Duration = Duration::from_secs(SILENT_AFTER_SECS as u64);

pub(crate) fn away(for_secs: u32) -> Workspace {
    Workspace::Away { for_secs }
}

pub(crate) fn alive(s: &mut S, workspace: Workspace, now: u64) -> Response {
    s.handle(Request::Alive { workspace }, true, now).response
}

pub(crate) fn heard(left_secs: Option<u64>) -> Response {
    Response::Heard {
        left_secs: left_secs.map(|s| s as u32),
    }
}

#[test]
fn a_workspace_that_is_away_ends_the_block_at_the_limit_with_its_agent_connected() {
    for gone in [Hold, Restore] {
        let world = World::new();
        let mut s = blocked_by_its_agent(&world, gone);
        assert_eq!(alive(&mut s, away(100), ASKED), heard(Some(LIMIT - 100)));
        assert_eq!(alive(&mut s, away(0), ASKED + 50), heard(Some(LIMIT - 150)));
        assert!(!s.tick(ASKED + LIMIT - 101));
        assert!(!leaves(&world), "{gone:?}");
        assert!(s.tick(ASKED + LIMIT - 100), "{gone:?}: said once");
        assert!(leaves(&world) && !s.tick(ASKED + LIMIT));
        assert_eq!(
            alive(&mut s, away(0), ASKED + LIMIT),
            Response::Refused(Refusal::NothingToHold)
        );
    }
}

#[test]
fn a_block_can_begin_with_its_clock_and_only_the_workspace_ends_that() {
    let world = World::new();
    let mut s = start(&world, 900);
    drop(s.handle(plan_request(Hold, false), true, 900));
    let block = Request::Hold {
        workspace: away(20),
    };
    let left_secs = Some(LIMIT as u32 - 20);
    let answer = s.handle(block, true, ASKED).response;
    assert_eq!(answer, Response::Held { left_secs });
    assert_eq!(alive(&mut s, Workspace::There, ASKED + 5), heard(None));
    s.tick(ASKED + 10 * LIMIT);
    assert!(!leaves(&world));
}

/// The clock started for a connected agent is still that agent's: when it goes, its setting
/// decides, and a hold goes on from the same start.
#[test]
fn an_agent_that_goes_during_its_clock_leaves_what_its_setting_says() {
    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Restore);
    s.handle(AWAY, true, ASKED);
    s.agent_gone(Gone::Closed, ASKED + 10);
    assert!(leaves(&world));

    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Hold);
    s.handle(AWAY, true, ASKED);
    s.agent_gone(Gone::Closed, ASKED + 200);
    assert!(!leaves(&world));
    s.tick(ASKED + LIMIT);
    assert!(leaves(&world), "not begun again");
}

#[test]
fn a_silent_agents_block_counts_from_its_last_word() {
    for gone in [Hold, Restore] {
        let world = World::new();
        let mut s = blocked_by_its_agent(&world, gone);
        let almost = SILENT - Duration::from_secs(1);
        assert!(!s.heard_nothing(almost, ASKED + 29));
        assert!(s.engine.hold_left(ASKED + 29).is_none(), "not silent yet");
        assert!(!s.heard_nothing(SILENT, ASKED + 30));
        assert!(!s.tick(ASKED + LIMIT - 1));
        assert!(!leaves(&world), "{gone:?}: silence opens nothing at once");
        assert!(s.tick(ASKED + LIMIT) && leaves(&world), "{gone:?}");

        let world = World::new();
        let mut s = blocked_by_its_agent(&world, gone);
        s.heard_nothing(SILENT, ASKED + 30);
        assert_eq!(alive(&mut s, away(0), ASKED + 40), heard(Some(LIMIT - 40)));
        assert_eq!(alive(&mut s, Workspace::There, ASKED + 50), heard(None));
    }
}

/// Why it ended is told in every greeting until the agent says the person was told.
#[test]
fn an_end_is_told_with_its_reason_until_it_was_heard() {
    let ends: [(Why, Does); 3] = [
        (Why::WorkspaceAway, |s| drop(s.handle(AWAY, true, ASKED))),
        (Why::AgentSilent, |s| {
            s.heard_nothing(SILENT, ASKED + 30);
        }),
        (Why::AgentGone, |s| s.agent_gone(Gone::Closed, ASKED)),
    ];
    for (why, begins) in ends {
        let world = World::new();
        let mut s = blocked_by_its_agent(&world, Hold);
        begins(&mut s);
        assert_eq!(told(&mut s, ASKED + 1), None, "{why:?}: still blocked");
        assert!(s.tick(ASKED + LIMIT));
        drop(s);
        let mut s = start(&world, ASKED + LIMIT + 10);
        let end = Some((why, 10));
        assert_eq!(told(&mut s, ASKED + LIMIT + 10), end, "over a restart");
        let heard_of = |tunnel| Request::EndHeard { tunnel };
        s.handle(heard_of(NUMBER + 1), true, ASKED + LIMIT + 10);
        assert_eq!(told(&mut s, ASKED + LIMIT + 10), end, "of another tunnel");
        s.handle(heard_of(NUMBER), true, ASKED + LIMIT + 10);
        assert_eq!(told(&mut s, ASKED + LIMIT + 10), None);
    }
}

/// `test_plan::apply`'s.
const NUMBER: u64 = 7;

pub(crate) fn told(s: &mut S, now: u64) -> Option<(Why, u32)> {
    let ended = s.untold(None, now)?;
    assert_eq!(ended.tunnel, NUMBER);
    Some((ended.why, ended.secs_ago))
}

/// What cannot be read lifts no block that is there, and begins none that is not.
#[test]
fn an_unreadable_message_keeps_a_block_for_its_whole_time() {
    for gone in [Hold, Restore] {
        let world = World::new();
        let mut s = blocked_by_its_agent(&world, gone);
        s.agent_gone(Gone::Unreadable, ASKED);
        s.tick(ASKED + LIMIT - 1);
        assert!(!leaves(&world), "{gone:?}");
        s.tick(ASKED + LIMIT);
        assert!(leaves(&world), "{gone:?}");
    }
    for (gone, opens) in [(Hold, false), (Restore, true)] {
        let world = World::new();
        let mut s = start(&world, 900);
        drop(s.handle(plan_request(gone, false), true, 900));
        s.agent_gone(Gone::Unreadable, ASKED);
        assert_eq!(leaves(&world), opens, "{gone:?}: from a tunnel that was up");
    }
}

/// A clock that could not be written down is finished as that, not as what the disk still says.
#[test]
fn a_clock_that_did_not_finish_starting_opens_nothing_before_its_time() {
    let world = World::new();
    let mut s = start(&world, 900);
    drop(s.handle(plan_request(Restore, false), true, 900));
    *world.fail_on.borrow_mut() = Some("save");
    let first = s.handle(AWAY, true, ASKED).response;
    assert!(matches!(first, Response::Refused(_)), "{first:?}");
    *world.fail_on.borrow_mut() = None;
    s.tick(ASKED + 60);
    assert!(!leaves(&world) && world.machine.borrow().devices.is_empty());
    s.tick(ASKED + LIMIT);
    assert!(leaves(&world));
}

/// Changing servers with the kill switch on: a Plan that fails over a tunnel that was up leaves
/// a block that lasts as long as its agent, not one that runs out.
#[test]
fn a_plan_that_fails_over_a_tunnel_blocks_for_as_long_as_the_agent_is_there() {
    let world = World::new();
    let mut s = start(&world, 900);
    drop(s.handle(plan_request(Hold, false), true, 900));
    *world.fail_on.borrow_mut() = Some("add_route");
    let failed = s.handle(plan_request(Hold, true), true, ASKED);
    assert!(matches!(failed.response, Response::Refused(_)));
    s.tick(ASKED + 10 * LIMIT);
    assert!(!leaves(&world));
    s.agent_gone(Gone::Closed, ASKED + 5_000);
    s.tick(ASKED + 5_000 + LIMIT);
    assert!(leaves(&world), "its clock began when the agent went");
}

/// Ten minutes is the helper's own limit: an agent that asks for more gets nothing, and what is in
/// force stays as it was, its clock and its setting too.
#[test]
fn an_agent_cannot_ask_for_a_longer_block_than_ten_minutes() {
    let asks = |secs: u32| {
        let mut asked = apply(plan_with(Restore, true));
        asked.hold_limit_secs = secs;
        Request::Apply(asked)
    };
    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Restore);
    s.handle(AWAY, true, ASKED);
    let before = (
        world.machine.borrow().clone(),
        world.journal.borrow().clone(),
    );
    let longer = s.handle(asks(601), true, ASKED + 10).response;
    assert_eq!(longer, Response::Refused(Refusal::HoldLimit));
    let after = (
        world.machine.borrow().clone(),
        world.journal.borrow().clone(),
    );
    assert_eq!(after, before);
    assert_eq!(
        s.engine.hold_left(ASKED + 10),
        Some(Duration::from_secs(LIMIT - 10))
    );
    s.agent_gone(Gone::Closed, ASKED + 20);
    assert!(
        leaves(&world),
        "still that agent's, and its setting says restore"
    );

    let ten = s.handle(asks(600), true, ASKED + 30).response;
    assert!(matches!(ten, Response::Applied { .. }), "{ten:?}");
}
