//! A machine nobody watches: where its traffic goes out its log says so, and the session's return
//! turns the VPN on again.

use super::*;

const GONE: Event = Event::Heard { in_force: false };

fn unwatched(block: bool) -> Tunnel {
    connected_of(TurnedOnBy::StartUpFile, block)
}

fn unprotected() -> Vec<Command> {
    vec![Command::Quiet, Command::Unprotected]
}

fn over() -> VpnState {
    VpnState::Stopped(VpnStopReason::WorkspaceAway)
}

/// The helper has nothing in force any more, and nobody told the agent.
#[test]
fn one_whose_block_is_gone_goes_off_and_comes_back_with_its_session() {
    let mut t = unwatched(true);
    after(&mut t, Event::SessionAway);
    assert_eq!(t.on(GONE), unprotected());
    assert_eq!(t.state(), over());
    assert_eq!(t.on(Event::SessionBack), vec![open(EXIT)]);
    let again = t.on(Event::SessionAway);
    assert_eq!(again, vec![Command::Quiet], "said once");
    assert_eq!(t.on(Event::SessionBack), vec![open(EXIT)]);
    for _ in 0..200 {
        t.on(LOST);
        assert_eq!(t.on(Event::RetryDue), vec![open(EXIT)]);
    }
    assert!(comes_up(&mut t).contains(&Command::ProtectedAgain));
}

#[test]
fn one_whose_block_is_gone_while_its_session_is_there_opens_at_once() {
    let mut t = unwatched(true);
    after(&mut t, Event::SessionAway);
    after(&mut t, Event::SessionBack);
    let commands = t.on(GONE);
    assert_eq!(commands, [unprotected(), vec![open(EXIT)]].concat());
}

#[test]
fn without_the_kill_switch_it_is_unprotected_from_the_start() {
    let mut t = unwatched(false);
    let put_back = vec![Command::Quiet, Command::Stop, Command::Unprotected];
    assert_eq!(after(&mut t, Event::SessionAway), put_back);
    assert_eq!(t.state(), over());
}

#[test]
fn turned_off_while_it_waits_for_its_session_it_stays_off() {
    let mut t = unwatched(true);
    after(&mut t, Event::SessionAway);
    t.on(GONE);
    assert_eq!(t.on(Event::TurnOff), vec![Command::Quiet]);
    assert!(t.on(Event::SessionBack).is_empty());
}

/// Its first sign-in after a start may come before its exit's.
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
/// is not confirmed.
#[test]
fn a_tunnel_made_while_the_workspace_is_away_blocks_and_opens_nothing() {
    use crate::kernel::reconnect::LinkState::*;
    use crate::kernel::vpn::drive::first_asks;
    let asked = |doubt, link| {
        let mut t = tunnel(true).resumed(true);
        let asks = first_asks(EXIT, doubt, link).into_iter();
        let commands = asks.flat_map(|ask| t.on(ask.event(5_000)));
        commands.collect::<Vec<_>>()
    };
    let away = [Reconnecting, SigningIn, Ending].map(|link| (None, Some(link)));
    let doubts = [KeyDoubt::NotNamed, KeyDoubt::Unreadable, KeyDoubt::Another];
    let doubted = doubts.map(|doubt| (Some(doubt), Some(Up)));
    for (doubt, link) in away.into_iter().chain(doubted).chain([(None, None)]) {
        let blocks = [Command::Quiet, HOLD];
        assert_eq!(asked(doubt, link), blocks, "{doubt:?}, {link:?}");
    }
    assert!(asked(None, Some(Up)).contains(&open(EXIT)));
}
