//! The workspace server lost and back (13, the thirteenth leak moment): while the agent signs
//! the account in again the tunnel spends no tries, the kill switch decides between holding the
//! block and putting everything back, and the session's return opens it again by itself.

use super::*;
use citadel_internal_service_types::vpn::VpnRetryReason;

const AWAY: VpnState = VpnState::Reconnecting {
    attempt: 0,
    next_try_ms: 0,
    because: Some(VpnRetryReason::ServerAway),
};

fn open() -> Vec<Command> {
    vec![Command::Open {
        server: EXIT,
        want: Want::Everything,
    }]
}

#[test]
fn with_the_kill_switch_the_block_holds_while_away_and_the_return_opens_again() {
    let mut t = connected(true);
    assert_eq!(t.on(Event::SessionAway), vec![Command::Hold]);
    assert_eq!(t.state(), AWAY);
    assert!(
        t.on(Event::Ended(Ending::Lost)).is_empty(),
        "its loss is the session's"
    );
    assert!(
        t.on(Event::RetryDue).is_empty(),
        "no try is spent while away"
    );
    assert_eq!(t.state(), AWAY);
    assert_eq!(t.on(Event::SessionBack), open());
    assert_eq!(t.state(), VpnState::Connecting);
}

#[test]
fn without_the_kill_switch_everything_is_put_back_while_away() {
    let mut t = connected(false);
    assert_eq!(t.on(Event::SessionAway), vec![Command::Stop]);
    assert_eq!(t.state(), AWAY);
    assert_eq!(t.on(Event::SessionBack), open());
}

#[test]
fn a_tunnel_whose_tries_ran_out_is_opened_again_when_the_session_returns() {
    let mut t = connected(true);
    for _ in REOPEN_DELAYS_MS {
        let _retry = t.on(Event::Ended(Ending::Lost));
        let _open = t.on(Event::RetryDue);
    }
    assert_eq!(t.on(Event::Ended(Ending::Lost)), vec![Command::Hold]);
    assert_eq!(t.state(), VpnState::Blocked);
    assert_eq!(t.on(Event::SessionBack), open());
}

#[test]
fn a_loss_seen_before_the_session_ends_is_overtaken_by_it() {
    let mut t = connected(true);
    let _retry = t.on(Event::Ended(Ending::Lost));
    assert_eq!(t.on(Event::SessionAway), vec![Command::Hold]);
    assert_eq!(t.state(), AWAY);
}

#[test]
fn the_session_says_nothing_to_a_tunnel_that_is_off_or_carrying() {
    let mut off = tunnel(true);
    assert!(off.on(Event::SessionAway).is_empty());
    assert!(off.on(Event::SessionBack).is_empty());
    assert_eq!(off.state(), VpnState::Off);
    let mut up = connected(true);
    assert!(up.on(Event::SessionBack).is_empty());
    assert_eq!(up.state(), VpnState::Connected);
}
