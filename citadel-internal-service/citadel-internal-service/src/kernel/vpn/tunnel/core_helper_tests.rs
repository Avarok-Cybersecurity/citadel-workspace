//! The helper goes away under a tunnel (docs/plans/vpn/24 §24.6): said at once, the block asked
//! for again, and the tunnel made again over it.

use super::*;

const GONE: Event = Event::HelperGone { now_ms: 1_000 };

fn lost(attempt: u32, ms: u32) -> VpnState {
    reconnecting(attempt, ms, Some(VpnRetryReason::HelperLost))
}

/// Control: ignore `HelperGone`, and the page says Connected over a computer nothing protects.
#[test]
fn a_tunnel_whose_helper_went_is_not_connected_and_comes_back_over_the_block() {
    let mut t = connected(true);
    let commands = t.on(GONE);
    assert_eq!(commands, vec![Command::Quiet, Command::HoldIn { ms: 0 }]);
    assert_eq!(t.state(), lost(0, 0));
    assert_eq!(t.on(Event::HoldDue), vec![HOLD]);
    assert_eq!(t.on(BLOCKS), vec![open(EXIT)]);
    assert_eq!(t.blocking(), Some(true));
    comes_up(&mut t);
}

/// Control: hold with the switch off, and the block the helper keeps from its journal stays.
#[test]
fn without_the_kill_switch_the_helpers_own_block_is_put_back_first() {
    let mut t = connected(false);
    t.on(GONE);
    assert_eq!(t.blocking(), Some(false));
    assert_eq!(t.on(Event::HoldDue), vec![Command::Stop]);
    // Nobody answers yet: asked again, and no tunnel is made over what was not put back.
    assert_eq!(t.on(Event::NotPutBack), vec![Command::StopIn { ms: 1_000 }]);
    assert_eq!(t.on(Event::StopDue), vec![Command::Stop]);
    assert_eq!(t.on(Event::PutBack), vec![open(EXIT)]);
}

#[test]
fn a_helper_that_keeps_going_away_is_waited_for_longer_each_time() {
    let mut t = connected(true);
    let mut now_ms = 1_000;
    for (nth, ms) in [0, 1_000, 2_000, 4_000].into_iter().enumerate() {
        t.on(Event::HelperGone { now_ms });
        assert_eq!(t.state(), lost(nth as u32, ms));
        t.on(Event::HoldDue);
        t.on(BLOCKS);
        comes_up(&mut t);
        now_ms += 10_000;
    }
    now_ms += 60_000;
    t.on(Event::HelperGone { now_ms });
    assert_eq!(t.state(), lost(0, 0), "it had stayed");
}

/// Under a block with no tunnel the state stays what it was, and the block is asked for again.
#[test]
fn a_block_whose_helper_went_is_asked_for_again() {
    let mut t = connected(true);
    after(
        &mut t,
        Event::Ended(Ending::Refused(RefuseReason::NotForYou)),
    );
    let state = t.state();
    assert_eq!(t.on(GONE), vec![Command::HoldIn { ms: 0 }]);
    assert_eq!(t.state(), state);
    assert_eq!(t.on(Event::HoldDue), vec![HOLD]);
}

#[test]
fn a_tunnel_that_is_off_has_no_helper_to_lose() {
    let mut t = connected(true);
    after(&mut t, Event::TurnOff);
    assert_eq!(t.on(GONE), vec![]);
    assert_eq!(t.state(), VpnState::Off);
}

fn applying(t: &mut Tunnel, failed: ApplyFailed) -> Vec<Command> {
    assert!(matches!(t.on(granted(vec![]))[..], [Command::Apply(_)]));
    t.on(Event::ApplyFailed(failed))
}

/// What a plan that fails leaves: nothing of a first start, the block of one that was up.
/// Control: put everything back on any failure, and the second half lifts the block.
#[test]
fn a_plan_that_fails_leaves_what_was_there_before_it() {
    let refused = VpnState::Stopped(VpnStopReason::HelperRefused);
    let not_reached = ApplyFailed::NotReached { now_ms: 1_000 };
    let started = |failed| {
        let mut t = tunnel(true);
        t.on(Event::TurnOn { server: EXIT });
        let commands = applying(&mut t, failed);
        answered(&mut t, &commands);
        (t.state(), t.blocking())
    };
    assert_eq!(started(ApplyFailed::Refused), (refused, Some(false)));
    assert_eq!(started(ApplyFailed::NoDevice), (refused, Some(false)));
    let never = VpnState::Stopped(VpnStopReason::CouldNotStart);
    assert_eq!(started(not_reached), (never, Some(false)));

    let again = |failed| {
        let mut t = connected(true);
        after(&mut t, LOST);
        t.on(Event::RetryDue);
        let commands = applying(&mut t, failed);
        answered(&mut t, &commands);
        assert!(!commands.contains(&Command::Stop), "{failed:?} lifts");
        (t.state(), t.blocking())
    };
    assert_eq!(again(ApplyFailed::Refused), (refused, Some(true)));
    assert_eq!(again(ApplyFailed::NoDevice), (refused, Some(true)));
    assert_eq!(again(not_reached), (lost(0, 0), Some(true)));
    let gone = ApplyFailed::HelperGone { now_ms: 1_000 };
    assert_eq!(again(gone), (lost(0, 0), Some(true)));
}

/// It went while a first plan was applied: nobody knows whether the rules are there.
#[test]
fn whether_it_blocks_is_unknown_until_the_helper_says() {
    let mut t = tunnel(true);
    t.on(Event::TurnOn { server: EXIT });
    applying(&mut t, ApplyFailed::HelperGone { now_ms: 1_000 });
    assert_eq!(t.blocking(), None);
    assert_eq!(t.on(Event::HoldDue), vec![HOLD]);
    t.on(BLOCKS_NOTHING);
    assert_eq!(t.blocking(), Some(false));
}
