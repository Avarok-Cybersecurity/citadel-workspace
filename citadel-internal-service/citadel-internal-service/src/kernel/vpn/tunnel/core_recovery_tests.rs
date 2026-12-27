//! A machine nobody watches: past the limit its traffic goes out, its log says so, and the
//! session's return turns the VPN on again.

use super::*;

fn unwatched(block: bool) -> Tunnel {
    connected_of(TurnedOnBy::StartUpFile, block)
}

fn unprotected() -> Vec<Command> {
    vec![Command::Quiet, Command::Unprotected]
}

fn over() -> VpnState {
    VpnState::Stopped(VpnStopReason::WorkspaceAway)
}

/// Control: treat it as a person's, and a server in a cupboard stays without its VPN.
#[test]
fn it_goes_off_at_the_limit_and_comes_back_with_its_session() {
    let mut t = unwatched(true);
    after(&mut t, Event::SessionAway { now_ms: 0 });
    assert_eq!(
        t.on(Event::BlockEnded(Because::WorkspaceAway)),
        unprotected()
    );
    assert_eq!(t.state(), over());
    assert_eq!(t.on(Event::SessionBack), vec![open(EXIT)]);
    let again = Event::SessionAway { now_ms: 9 };
    assert_eq!(t.on(again), vec![Command::Quiet], "said once");
    assert_eq!(t.on(Event::SessionBack), vec![open(EXIT)]);
    for _ in 0..200 {
        t.on(LOST);
        assert_eq!(t.on(Event::RetryDue), vec![open(EXIT)]);
    }
    assert!(comes_up(&mut t).contains(&Command::ProtectedAgain));
}

#[test]
fn one_whose_block_ended_as_its_session_came_back_opens_at_once() {
    let mut t = unwatched(true);
    after(&mut t, Event::SessionAway { now_ms: 0 });
    after(&mut t, Event::SessionBack);
    let commands = t.on(Event::BlockEnded(Because::WorkspaceAway));
    assert_eq!(commands, [unprotected(), vec![open(EXIT)]].concat());
}

#[test]
fn without_the_kill_switch_it_is_unprotected_from_the_start() {
    let mut t = unwatched(false);
    let away = Event::SessionAway { now_ms: 0 };
    let put_back = vec![Command::Quiet, Command::Stop, Command::Unprotected];
    assert_eq!(after(&mut t, away), put_back);
}

#[test]
fn turned_off_after_the_limit_it_stays_off() {
    let mut t = unwatched(true);
    after(&mut t, Event::SessionAway { now_ms: 0 });
    t.on(Event::BlockEnded(Because::WorkspaceAway));
    assert_eq!(t.on(Event::TurnOff), vec![Command::Quiet]);
    assert!(t.on(Event::SessionBack).is_empty());
}

/// Its first sign-in after a start may come before its exit's.
/// Control: say blocked by the number of tries alone, and it is said of a computer that is open.
#[test]
fn its_first_start_is_tried_without_end() {
    let mut t = Tunnel::new(asked(true), TurnedOnBy::StartUpFile).after_an_outage();
    t.on(Event::TurnOn { server: EXIT });
    for _ in 0..200 {
        t.on(LOST);
        assert_eq!(t.on(Event::RetryDue), vec![open(EXIT)]);
        assert_ne!(t.state(), VpnState::Blocked, "nothing is in force");
        assert_eq!(t.blocking(), Some(false));
    }
    assert!(comes_up(&mut t).contains(&Command::ProtectedAgain));
}

/// The agent restarted while the helper blocks for the tunnel its last run had.
/// Control: count nothing as in force, and the first failed try gives the block up.
#[test]
fn a_tunnel_made_again_after_a_restart_keeps_the_block_it_found() {
    let mut t = tunnel(true).resumed(true);
    assert_eq!(t.blocking(), Some(true));
    let on = t.on(Event::TurnOn { server: EXIT });
    assert_eq!(on, vec![Command::Quiet, HOLD, open(EXIT)]);
    t.on(BLOCKS);
    for _ in 0..=2 * TRIES {
        after(&mut t, LOST);
        assert_eq!(t.blocking(), Some(true));
        t.on(Event::RetryDue);
    }
    assert_eq!(t.state(), VpnState::Blocked);
    let mut t = tunnel(true).resumed(true);
    let off = t.on(Event::TurnOff);
    assert_eq!(off, vec![Command::Quiet, Command::Stop]);
}

/// The tunnel is made while the workspace is not there: its session ended meanwhile, or the server
/// is not confirmed. A word that it is there ends the block's clock, and an agent that starts again
/// and again would keep the computer blocked without end.
/// Control: ask for the tunnel first, and its first word is that the workspace is there.
#[test]
fn a_tunnel_made_while_the_workspace_is_away_never_says_that_it_is_there() {
    use crate::kernel::reconnect::LinkState::*;
    use crate::kernel::vpn::{drive::first_asks, KeyDoubt};
    let there = |doubt, link| {
        let mut t = tunnel(true).resumed(true);
        let asks = first_asks(EXIT, doubt, link).into_iter();
        let said: Vec<_> = asks
            .flat_map(|ask| t.on(ask.event(5_000)))
            .filter_map(|command| match command {
                Command::Hold { away_since_ms } => Some(away_since_ms.is_none()),
                Command::Open { .. } => panic!("opened over {doubt:?}, {link:?}"),
                _ => None,
            })
            .collect();
        assert!(!said.is_empty(), "it blocks: {doubt:?}, {link:?}");
        said.contains(&true)
    };
    for link in [Some(Reconnecting), Some(SigningIn), Some(Ending), None] {
        assert!(!there(None, link), "{link:?}");
    }
    for doubt in [KeyDoubt::NotNamed, KeyDoubt::Unreadable, KeyDoubt::Another] {
        assert!(!there(Some(doubt), Some(Up)), "{doubt:?}");
    }
    assert_eq!(first_asks(EXIT, None, Some(Up)).len(), 1);
}
