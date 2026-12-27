//! What the person does: off, a pause, and off while the helper does not answer.

use super::*;
use citadel_internal_service_types::vpn::VpnTurnOffWait;

const OFF: [Command; 2] = [Command::Quiet, Command::Stop];

fn turning_off(because: Option<VpnTurnOffWait>) -> VpnState {
    VpnState::TurningOff { because }
}

/// Control: say `Off` as the person asks, and the page says so while the helper still blocks.
#[test]
fn it_is_off_once_the_helper_put_everything_back() {
    let mut t = connected(true);
    assert_eq!(t.on(Event::TurnOff), OFF);
    assert_eq!(t.state(), turning_off(None));
    assert_eq!(t.on(Event::PutBack), vec![], "the person knows");
    assert_eq!((t.state(), t.blocking()), (VpnState::Off, Some(false)));
    assert_eq!(t.on(LOST), vec![]);
    assert_eq!(t.on(Event::TurnOff), vec![Command::Quiet], "nothing there");
    assert_eq!(t.state(), VpnState::Off);
}

/// Control: ask once, and a helper that was down for a moment leaves the computer blocked.
#[test]
fn a_turn_off_the_helper_did_not_answer_is_asked_again_until_it_does() {
    let mut t = connected(true);
    after(&mut t, LOST);
    t.on(Event::TurnOff);
    for (tries, ms) in REOPEN_DELAYS_MS.into_iter().enumerate() {
        assert_eq!(t.on(Event::NotPutBack), vec![Command::StopIn { ms }]);
        let waits = turning_off(Some(VpnTurnOffWait::HelperNotAnswering));
        assert_eq!((t.state(), t.blocking()), (waits, Some(true)), "{tries}");
        assert_eq!(t.on(Event::StopDue), vec![Command::Stop]);
    }
    // The person asks again: at once.
    assert_eq!(t.on(Event::TurnOff), OFF);
    t.on(Event::PutBack);
    assert_eq!(t.state(), VpnState::Off);
    assert_eq!(t.on(Event::StopDue), vec![], "a late timer");
}

#[test]
fn turning_on_while_turning_off_starts_over_what_is_there() {
    let mut t = connected(true);
    t.on(Event::TurnOff);
    t.on(Event::NotPutBack);
    let on = Event::Change {
        server: EXIT,
        asked: asked(true),
    };
    assert_eq!(t.on(on), vec![Command::Quiet, HOLD, open(EXIT)]);
    assert_eq!(t.on(Event::StopDue), vec![], "the turn-off is over");
    comes_up(&mut t);
}

/// The page says that nothing is blocked once the switch is off, so the helper has to let go: no
/// tunnel is made before the session is back. Controls: hold only what blocks in `anew`, and the
/// computer stays blocked up to the helper's limit; say `Some(false)` before the helper has let
/// go, and the page is wrong for as long as it does not answer.
#[test]
fn the_kill_switch_turned_off_while_the_workspace_is_away_lets_go_at_once() {
    let mut t = connected(true);
    after(&mut t, Event::SessionAway { now_ms: 1_000 });
    assert_eq!(t.blocking(), Some(true));
    let off = |block_when_dropped| Event::Change {
        server: EXIT,
        asked: asked(block_when_dropped),
    };
    assert_eq!(t.on(off(false)), OFF);
    assert_eq!(t.blocking(), None, "not until the helper has answered");
    assert_eq!(t.on(Event::NotPutBack), vec![Command::StopIn { ms: 1_000 }]);
    assert_eq!(t.on(Event::StopDue), vec![Command::Stop]);
    t.on(Event::PutBack);
    assert_eq!(t.blocking(), Some(false));
    let because = Some(VpnRetryReason::ServerAway);
    let state = t.state();
    assert!(
        matches!(state, VpnState::Reconnecting { because: why, .. } if why == because),
        "{state:?}"
    );
    assert_eq!(t.on(Event::SessionBack), vec![open(EXIT)]);
}

/// A plan is on its way to the helper when the person turns the VPN off.
/// Control: count a plan as in force only once it is confirmed, and its rules outlive the VPN.
#[test]
fn turning_off_while_a_plan_is_applied_undoes_it() {
    let mut t = tunnel(true);
    t.on(Event::TurnOn { server: EXIT });
    t.on(granted(vec![]));
    assert_eq!(t.on(Event::TurnOff), OFF);
    assert_eq!(t.state(), turning_off(None));
    t.on(Event::PutBack);
    assert_eq!(t.state(), VpnState::Off);
}

fn pause(now_ms: u64) -> Event {
    Event::Pause {
        seconds: 3_600,
        now_ms,
    }
}

/// 24 §24.1. Control: open without the block, and a tunnel that does not come back after the
/// pause leaves the computer open.
#[test]
fn a_pause_is_capped_and_after_it_the_block_is_back_before_the_tunnel() {
    let mut t = connected(true);
    let until_ms = 1_000 + u64::from(MAX_PAUSE_SECS) * 1_000;
    let commands = after(&mut t, pause(1_000));
    let paused = [OFF.to_vec(), vec![Command::ResumeAt { ms: until_ms }]].concat();
    assert_eq!(commands, paused);
    let state = VpnState::Paused { until_ms };
    assert_eq!((t.state(), t.blocking()), (state, Some(false)));
    let commands = t.on(Event::Resume { now_ms: until_ms });
    assert!(matches!(
        commands[..],
        [Command::Block(_), Command::Open { .. }]
    ));
    t.on(BLOCKS);
    let waits = vec![Command::Quiet, Command::RetryIn { ms: 1_000 }];
    assert_eq!(t.on(LOST), waits);
    assert_eq!(t.blocking(), Some(true));
}

#[test]
fn without_the_kill_switch_a_pause_ends_in_a_tunnel_and_no_block() {
    let mut t = connected(false);
    after(&mut t, pause(1_000));
    assert_eq!(t.on(Event::Resume { now_ms: 2_000 }), vec![open(EXIT)]);
}
