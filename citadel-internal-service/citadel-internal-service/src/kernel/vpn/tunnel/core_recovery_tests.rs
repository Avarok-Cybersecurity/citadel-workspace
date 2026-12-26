//! Recovering from an outage of the workspace: how long the tunnel tries once the session is
//! back, and what a machine nobody watches does past the limit.

use super::away::*;
use super::*;

/// The first retries after a return, all failing: what each is answered with.
fn fails(t: &mut Tunnel, times: usize) -> Vec<u32> {
    let retry = |_| match t.on(Event::Ended(Ending::Lost))[..] {
        [Command::RetryIn { ms }] => {
            assert!(matches!(t.on(Event::RetryDue)[0], Command::Open { .. }));
            ms
        }
        ref other => panic!("not tried again: {other:?}"),
    };
    (0..times).map(retry).collect()
}

/// The exit's agent signs in again on its own schedule: half a minute between its tries.
/// Control: let `delay_ms` end with the delays and the sixth failure blocks for good.
#[test]
fn an_exit_back_minutes_after_the_session_is_reached_by_itself() {
    for block in [true, false] {
        let mut t = connected(block);
        let _away = t.on(AWAY_AT);
        let opened = if block { reopened() } else { tried_from(1) };
        assert_eq!(t.on(back(1)), opened);
        let waits = fails(&mut t, 30);
        assert_eq!(waits[..5], REOPEN_DELAYS_MS);
        assert!(waits[5..].iter().all(|ms| *ms == 16_000));
        assert!(matches!(t.on(granted(vec![]))[..], [Command::Apply(_)]));
        assert_eq!(t.on(Event::Applied), vec![Command::Read]);
        assert_eq!(t.state(), VpnState::Connected);
    }
}

#[test]
fn an_exit_that_never_returns_ends_a_persons_tunnel_at_the_limit() {
    let why = VpnStopReason::ExitUnreachable;
    for (block, ended) in [(true, let_go(why)), (false, vec![Command::Stop])] {
        let mut t = connected(block);
        let _away = t.on(AWAY_AT);
        let _open = t.on(back(1));
        let _waits = fails(&mut t, 9);
        assert_eq!(t.on(Event::AwayTooLong), ended);
        assert_eq!(t.state(), VpnState::Stopped(why));
    }
}

#[test]
fn a_tunnel_up_again_has_its_usual_tries_and_no_limit() {
    let mut t = connected(true);
    let _away = t.on(AWAY_AT);
    let _open = t.on(back(1));
    let _applied = (t.on(granted(vec![])), t.on(Event::Applied));
    assert!(t.on(Event::AwayTooLong).is_empty(), "that outage is over");
    let _waits = fails(&mut t, REOPEN_DELAYS_MS.len());
    assert_eq!(t.on(Event::Ended(Ending::Lost)), vec![Command::Hold]);
    assert_eq!(t.state(), VpnState::Blocked);
}

const PUT_BACK: [Command; 2] = [Command::Stop, Command::Unprotected];

/// Control: swap the two `TurnedOnBy` arms and both this and the tests above fail.
#[test]
fn a_machine_nobody_watches_goes_off_at_the_limit_and_comes_back_with_its_session() {
    let mut t = connected_of(TurnedOnBy::StartUpFile, true);
    assert_eq!(t.on(AWAY_AT), held());
    assert_eq!(t.on(Event::AwayTooLong), PUT_BACK);
    assert_eq!(t.state(), TOO_LONG);
    assert_eq!(t.on(back(3_000_000)), open());
    let again = Event::SessionAway {
        now_ms: LEFT_MS + 3_001_000,
    };
    assert_eq!(t.on(again), vec![Command::Stop], "said once, never blocked");
    assert_eq!(t.state(), TOO_LONG);
    assert_eq!(t.on(back(4_000_000)), open());
    let _waits = fails(&mut t, 200);
    assert!(matches!(t.on(granted(vec![]))[..], [Command::Apply(_)]));
    let up = vec![Command::Read, Command::ProtectedAgain];
    assert_eq!(t.on(Event::Applied), up);
}

#[test]
fn a_machine_nobody_watches_whose_exit_is_late_is_unblocked_at_the_limit_and_goes_on_trying() {
    let mut t = connected_of(TurnedOnBy::StartUpFile, true);
    let _held = t.on(AWAY_AT);
    assert_eq!(t.on(back(1)), reopened());
    let _waits = fails(&mut t, 9);
    let again = Command::RetryIn { ms: 16_000 };
    assert_eq!(
        t.on(Event::AwayTooLong),
        [PUT_BACK.to_vec(), vec![again]].concat()
    );
    assert_eq!(t.on(Event::RetryDue), open());
}

#[test]
fn a_machine_nobody_watches_without_the_kill_switch_is_unprotected_from_the_start() {
    let mut t = connected_of(TurnedOnBy::StartUpFile, false);
    assert_eq!(t.on(AWAY_AT), PUT_BACK);
    assert_eq!(t.on(back(3_000_000)), open());
    let _waits = fails(&mut t, 200);
}

#[test]
fn a_machine_nobody_watches_that_slept_past_the_limit_opens_at_once() {
    let mut t = connected_of(TurnedOnBy::StartUpFile, true);
    let _held = t.on(AWAY_AT);
    let at_once = [PUT_BACK.to_vec(), open()].concat();
    assert_eq!(t.on(back(3_000_000)), at_once);
}

#[test]
fn a_tunnel_started_after_an_outage_took_the_last_one_tries_with_no_end() {
    let mut t = tunnel_of(TurnedOnBy::StartUpFile, true).after_an_outage();
    assert_eq!(t.on(Event::TurnOn { server: EXIT }), open());
    let _waits = fails(&mut t, 200);
    assert!(matches!(t.on(granted(vec![]))[..], [Command::Apply(_)]));
    assert!(t.on(Event::Applied).contains(&Command::ProtectedAgain));
}

#[test]
fn a_machine_turned_off_after_the_limit_stays_off() {
    let mut t = connected_of(TurnedOnBy::StartUpFile, true);
    let _held = t.on(AWAY_AT);
    let _off = t.on(Event::AwayTooLong);
    assert!(t.on(Event::TurnOff).is_empty(), "already put back");
    assert!(t.on(back(3_000_000)).is_empty());
}
