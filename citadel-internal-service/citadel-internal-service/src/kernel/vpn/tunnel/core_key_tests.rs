//! A server answers for the workspace and is not known to be it (docs/plans/vpn/24): the block stays
//! until the person ends it or a server that is confirmed answers, and no tunnel runs meanwhile.

use super::*;

fn doubted(doubt: KeyDoubt) -> Event {
    Event::ServerKey { doubt }
}

fn waits(because: VpnRetryReason) -> VpnState {
    VpnState::Reconnecting {
        attempt: 0,
        next_try_ms: 0,
        because: Some(because),
    }
}

fn said(doubt: KeyDoubt) -> VpnState {
    match doubt {
        KeyDoubt::NotNamed => waits(VpnRetryReason::ServerNotConfirmed),
        KeyDoubt::Unreadable => waits(VpnRetryReason::ServerKeyUnreadable),
        KeyDoubt::Another => VpnState::Stopped(VpnStopReason::WorkspaceKeyChanged),
    }
}

const EACH: [KeyDoubt; 3] = [KeyDoubt::NotNamed, KeyDoubt::Unreadable, KeyDoubt::Another];

#[test]
fn the_block_stays_however_often_such_a_server_answers_and_only_the_person_ends_it() {
    for doubt in EACH {
        let mut t = connected(true);
        after(&mut t, Event::SessionAway);
        for _ in 0..1_000 {
            let commands = after(&mut t, doubted(doubt));
            assert!(!commands.contains(&Command::Stop), "{doubt:?} lifts");
            assert_eq!((t.state(), t.blocking()), (said(doubt), Some(true)));
        }
        after(&mut t, Event::TurnOff);
        assert_eq!((t.state(), t.blocking()), (VpnState::Off, Some(false)));
    }
}

#[test]
fn a_running_tunnel_ends_at_once_and_opens_only_for_a_server_that_is_confirmed() {
    let mut t = connected(true);
    let commands = after(&mut t, doubted(KeyDoubt::NotNamed));
    assert_eq!(commands, [Command::Quiet, HOLD]);
    assert_eq!(t.state(), said(KeyDoubt::NotNamed));
    assert!(t.on(Event::RetryDue).is_empty(), "nothing is opened");
    let back = t.on(Event::SessionBack);
    assert_eq!(back, [Command::Quiet, open(EXIT)]);
}

/// Another key: not even the workspace's own return brings the tunnel back, only the person.
#[test]
fn after_another_key_only_the_person_turns_it_on() {
    let mut t = connected(true);
    let commands = after(&mut t, doubted(KeyDoubt::Another));
    assert_eq!(commands, [Command::Quiet, HOLD]);
    assert!(t.on(Event::RetryDue).is_empty());
    assert!(after(&mut t, Event::SessionBack).is_empty());
    let changed = said(KeyDoubt::Another);
    assert_eq!((t.state(), t.blocking()), (changed, Some(true)));
    let on = t.on(Event::TurnOn { server: EXIT });
    assert!(on.contains(&open(EXIT)));
}

/// Asked for right behind a turn-on, as the agent does for a session not confirmed.
#[test]
fn one_turned_on_meanwhile_does_not_run() {
    for doubt in EACH {
        let mut t = tunnel(true);
        t.on(Event::TurnOn { server: EXIT });
        after(&mut t, doubted(doubt));
        assert_eq!((t.state(), t.blocking()), (said(doubt), Some(false)));
    }
}
