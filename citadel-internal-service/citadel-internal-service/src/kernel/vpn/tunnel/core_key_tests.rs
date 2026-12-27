//! A server answers for the workspace and is not known to be it (docs/plans/vpn/24): the block
//! has the limit of any absence, once, and no tunnel runs meanwhile.

use super::*;
use crate::kernel::vpn::tunnel::core_away::DoubtedBlock;

const LEFT: u64 = 5_000;

fn doubted(doubt: KeyDoubt, now_ms: u64) -> Event {
    Event::ServerKey { doubt, now_ms }
}

fn since(away_since_ms: u64) -> Command {
    Command::Hold {
        away_since_ms: Some(away_since_ms),
    }
}

fn waits(because: VpnRetryReason) -> VpnState {
    VpnState::Reconnecting {
        attempt: 0,
        next_try_ms: 0,
        because: Some(because),
    }
}

fn said(doubt: KeyDoubt) -> (VpnState, VpnStopReason) {
    let changed = VpnStopReason::WorkspaceKeyChanged;
    match doubt {
        KeyDoubt::NotNamed => (
            waits(VpnRetryReason::ServerNotConfirmed),
            VpnStopReason::WorkspaceNotConfirmed,
        ),
        KeyDoubt::Unreadable => (
            waits(VpnRetryReason::ServerKeyUnreadable),
            VpnStopReason::WorkspaceKeyUnreadable,
        ),
        KeyDoubt::Another => (VpnState::Stopped(changed), changed),
    }
}

const EACH: [KeyDoubt; 3] = [KeyDoubt::NotNamed, KeyDoubt::Unreadable, KeyDoubt::Another];

/// Controls: start the clock at each answer, and the block never ends; say every end alike, and
/// a changed key reads as an outage.
#[test]
fn the_block_ends_once_after_ten_minutes_however_often_it_answers_and_the_notice_says_why() {
    for doubt in EACH {
        let (state, why) = said(doubt);
        let mut t = connected(true);
        after(&mut t, Event::SessionAway { now_ms: LEFT });
        for minute in 1..10 {
            after(&mut t, doubted(doubt, LEFT + minute * 60_000));
            assert_eq!((t.state(), t.blocking()), (state, Some(true)));
            assert_eq!(t.hold(), since(LEFT), "counted once");
        }
        let told = vec![Command::Quiet, Command::BlockingEnded(why)];
        assert_eq!(t.on(Event::BlockEnded(Because::WorkspaceAway)), told);
        assert_eq!(
            (t.state(), t.blocking()),
            (VpnState::Stopped(why), Some(false))
        );
        after(&mut t, doubted(doubt, LEFT + 1_000_000));
        assert_eq!((t.block_ends_ms(), t.blocking()), (None, Some(false)));
    }
}

/// Control: leave the phase alone, and the tunnel goes on through a session not confirmed.
#[test]
fn a_running_tunnel_ends_at_once_and_opens_only_for_a_server_that_is_confirmed() {
    let mut t = connected(true);
    let quiet = |commands: Vec<Command>| commands.contains(&Command::Quiet);
    assert!(quiet(after(&mut t, doubted(KeyDoubt::NotNamed, LEFT))));
    assert_eq!(t.state(), said(KeyDoubt::NotNamed).0);
    assert!(t.on(Event::RetryDue).is_empty(), "nothing is opened");
    let back = t.on(Event::SessionBack);
    assert_eq!(back, [Command::Quiet, HOLD, open(EXIT)]);
}

/// Another key: not even the workspace's own return brings the tunnel back, only the person.
#[test]
fn after_another_key_only_the_person_turns_it_on() {
    let mut t = connected(true);
    after(&mut t, doubted(KeyDoubt::Another, LEFT));
    assert!(t.on(Event::RetryDue).is_empty());
    let back = after(&mut t, Event::SessionBack);
    assert!(!back.contains(&open(EXIT)));
    assert_eq!(t.state(), said(KeyDoubt::Another).0);
    let on = t.on(Event::TurnOn { server: EXIT });
    assert!(on.contains(&open(EXIT)));
}

/// Asked for right behind a turn-on, as the agent does for a session not confirmed.
#[test]
fn one_turned_on_meanwhile_does_not_run() {
    for doubt in EACH {
        let mut t = tunnel(true);
        t.on(Event::TurnOn { server: EXIT });
        after(&mut t, doubted(doubt, LEFT));
        assert_eq!((t.state(), t.blocking()), (said(doubt).0, Some(false)));
    }
}

#[test]
fn turning_it_off_works_at_any_time() {
    for doubt in EACH {
        let mut t = connected(true);
        after(&mut t, doubted(doubt, LEFT));
        after(&mut t, Event::TurnOff);
        assert_eq!((t.state(), t.blocking()), (VpnState::Off, Some(false)));
    }
}

/// Control: leave the clock of the absence before it running, and the block ends by itself.
#[test]
fn under_the_other_rule_only_the_person_ends_the_block() {
    for doubt in EACH {
        let mut t = connected(true);
        after(&mut t, Event::SessionAway { now_ms: LEFT });
        let (next, commands) = t.doubted_under(DoubtedBlock::StaysOn, doubt, LEFT + 1);
        t.phase = next.expect("it was up");
        assert_eq!(commands.last(), Some(&HOLD), "with no absence, so no clock");
        assert_eq!((t.block_ends_ms(), t.blocking()), (None, Some(true)));
        after(&mut t, Event::TurnOff);
        assert_eq!(t.blocking(), Some(false));
    }
}
