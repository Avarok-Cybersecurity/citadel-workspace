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

pub(super) const OPEN: Command = Command::Open {
    server: EXIT,
    want: Want::Everything,
};

pub(super) fn open() -> Vec<Command> {
    vec![OPEN]
}

/// Opened again, with the limit of the outage it recovers from still running.
pub(super) fn reopened() -> Vec<Command> {
    let ms = LEFT_MS + 600_000;
    vec![OPEN, Command::LimitAt { ms }]
}

/// The same without the kill switch: the limit is of the tries, from the return `after`.
pub(super) fn tried_from(after: u64) -> Vec<Command> {
    let ms = LEFT_MS + after + 600_000;
    vec![OPEN, Command::LimitAt { ms }]
}

/// What a person's kill switch lets go with at the limit.
pub(super) fn let_go(why: VpnStopReason) -> Vec<Command> {
    vec![Command::Stop, Command::BlockingEnded(why)]
}

/// When the session leaves in these tests, and when it returns `after` milliseconds later.
pub(super) const LEFT_MS: u64 = 5_000;
pub(super) const AWAY_AT: Event = Event::SessionAway { now_ms: LEFT_MS };

pub(super) fn back(after: u64) -> Event {
    Event::SessionBack {
        now_ms: LEFT_MS + after,
    }
}

/// The block held, and told when it ends.
pub(super) fn held() -> Vec<Command> {
    let ms = LEFT_MS + 600_000;
    vec![Command::Hold, Command::LimitAt { ms }]
}

pub(super) const TOO_LONG: VpnState = VpnState::Stopped(VpnStopReason::WorkspaceAway);

#[test]
fn with_the_kill_switch_the_block_holds_while_away_and_the_return_opens_again() {
    let mut t = connected(true);
    assert_eq!(t.on(AWAY_AT), held());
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
    assert_eq!(t.on(back(1)), reopened());
    assert_eq!(t.state(), VpnState::Connecting);
}

#[test]
fn without_the_kill_switch_everything_is_put_back_while_away() {
    let mut t = connected(false);
    assert_eq!(t.on(AWAY_AT), vec![Command::Stop]);
    assert_eq!(t.state(), AWAY);
    assert_eq!(t.on(back(1)), tried_from(1));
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
    assert_eq!(t.on(back(1)), open());
}

#[test]
fn a_loss_seen_before_the_session_ends_is_overtaken_by_it() {
    let mut t = connected(true);
    let _retry = t.on(Event::Ended(Ending::Lost));
    assert_eq!(t.on(AWAY_AT), held());
    assert_eq!(t.state(), AWAY);
}

#[test]
fn the_session_says_nothing_to_a_tunnel_that_is_off_or_carrying() {
    let mut off = tunnel(true);
    assert!(off.on(AWAY_AT).is_empty());
    assert!(off.on(back(1)).is_empty());
    assert_eq!(off.state(), VpnState::Off);
    let mut up = connected(true);
    assert!(up.on(back(1)).is_empty());
    assert_eq!(up.state(), VpnState::Connected);
}

#[test]
fn a_session_back_just_under_ten_minutes_opens_the_tunnel_again() {
    let mut t = connected(true);
    assert_eq!(t.on(AWAY_AT), held());
    assert_eq!(t.on(back(599_999)), reopened());
}

#[test]
fn a_session_back_at_ten_minutes_finds_the_tunnel_off_until_it_is_turned_on() {
    let mut t = connected(true);
    let _held = t.on(AWAY_AT);
    assert_eq!(t.on(back(600_000)), let_go(VpnStopReason::WorkspaceAway));
    assert_eq!(t.state(), TOO_LONG);
    assert!(t.on(back(600_001)).is_empty(), "it does not come back");
    assert_eq!(t.on(Event::TurnOn { server: EXIT }), open());
}

#[test]
fn a_session_the_server_still_holds_ends_the_block_at_the_limit() {
    let mut t = connected(true);
    let _held = t.on(AWAY_AT);
    let gone = t.on(Event::AwayTooLong);
    assert_eq!(gone, let_go(VpnStopReason::WorkspaceAway));
    assert_eq!(t.state(), TOO_LONG);
    assert!(t.on(back(3_000_000)).is_empty(), "nor does a late return");
    assert_eq!(t.state(), TOO_LONG);
}

#[test]
fn a_second_outage_before_the_tunnel_is_up_does_not_start_another_wait() {
    let mut t = connected(true);
    let _held = t.on(AWAY_AT);
    assert_eq!(t.on(back(400_000)), reopened());
    let again = Event::SessionAway {
        now_ms: LEFT_MS + 401_000,
    };
    assert_eq!(t.on(again.clone()), held());
    assert_eq!(t.on(back(402_000)), reopened());
    let _applied = (t.on(granted(vec![])), t.on(Event::Applied));
    let ms = LEFT_MS + 401_000 + 600_000;
    let anew = vec![Command::Hold, Command::LimitAt { ms }];
    assert_eq!(t.on(again), anew, "it carried in between: a new block");
}

/// Control: give `away`'s kill-switch-off arm the block's deadline, and the wait ends.
#[test]
fn without_the_kill_switch_the_wait_for_the_session_has_no_limit() {
    let mut t = connected(false);
    assert_eq!(t.on(AWAY_AT), vec![Command::Stop]);
    assert!(t.on(Event::AwayTooLong).is_empty());
    assert_eq!(t.state(), AWAY);
    assert_eq!(t.on(back(30_000_000)), tried_from(30_000_000));
}

/// The link the tunnel rides may die well before the session is known to be gone.
/// Control: count from `SessionAway`'s time in `away`, and the limit is a minute late.
#[test]
fn the_ten_minutes_count_from_when_the_tunnel_stopped_carrying() {
    let died = Event::StoppedCarrying { now_ms: LEFT_MS };
    let noticed = Event::SessionAway {
        now_ms: LEFT_MS + 62_000,
    };
    for tries in [1, REOPEN_DELAYS_MS.len() + 1] {
        let mut t = connected(true);
        assert!(t.on(died.clone()).is_empty());
        for _ in 0..tries {
            let _retry = (t.on(Event::Ended(Ending::Lost)), t.on(Event::RetryDue));
        }
        let blocked = t.state() == VpnState::Blocked;
        assert_eq!(blocked, tries > REOPEN_DELAYS_MS.len());
        assert_eq!(t.on(noticed.clone()), held());
    }
}

/// Blocked for an hour because the exit is gone, then the workspace goes too.
/// Control: drop `outage_ms` from `away` and the block ends the moment the session does.
#[test]
fn an_older_block_with_another_cause_gets_this_outages_ten_minutes() {
    let mut t = connected(true);
    let _died = t.on(Event::StoppedCarrying { now_ms: 1 });
    for _ in 0..=REOPEN_DELAYS_MS.len() {
        let _retry = (t.on(Event::Ended(Ending::Lost)), t.on(Event::RetryDue));
    }
    assert_eq!(t.state(), VpnState::Blocked);
    let now_ms = 3_600_000;
    let ms = now_ms - 62_000 + 600_000;
    let held = vec![Command::Hold, Command::LimitAt { ms }];
    assert_eq!(t.on(Event::SessionAway { now_ms }), held);
}

/// Its connection healed after the tries ran out, or the exit came back: nothing says so.
/// Control: ignore `LookDue` and the machine stays blocked with everything it needs up.
#[test]
fn a_blocked_tunnel_looks_for_its_server_again_until_it_answers() {
    let mut t = connected(true);
    for _ in 0..=REOPEN_DELAYS_MS.len() {
        let _retry = (t.on(Event::Ended(Ending::Lost)), t.on(Event::RetryDue));
    }
    for _ in 0..100 {
        assert_eq!(t.state(), VpnState::Blocked);
        assert_eq!(t.on(Event::LookDue), open());
        assert_eq!(t.state(), VpnState::Blocked, "still, while it looks");
        assert_eq!(t.on(Event::Ended(Ending::Lost)), vec![Command::Hold]);
    }
    let _look = t.on(Event::LookDue);
    let _applied = (t.on(granted(vec![])), t.on(Event::Applied));
    assert_eq!(t.state(), VpnState::Connected);
    assert!(t.on(Event::LookDue).is_empty());
}

#[test]
fn a_tunnel_that_carried_again_counts_from_its_next_loss() {
    let mut t = connected(true);
    let _died = t.on(Event::StoppedCarrying { now_ms: 1 });
    let _retry = (t.on(Event::Ended(Ending::Lost)), t.on(Event::RetryDue));
    let _applied = (t.on(granted(vec![])), t.on(Event::Applied));
    assert_eq!(t.on(AWAY_AT), held());
}
