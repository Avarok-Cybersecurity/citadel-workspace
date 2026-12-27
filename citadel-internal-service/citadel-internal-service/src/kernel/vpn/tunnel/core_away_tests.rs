//! The workspace server lost and back (docs/plans/vpn/24 §24.1): no try is spent while it is
//! away, the helper is told since when, and its clock ends the block, that and nothing else.

use super::*;

const AWAY: VpnState = VpnState::Reconnecting {
    attempt: 0,
    next_try_ms: 0,
    because: Some(VpnRetryReason::ServerAway),
};
const LEFT: u64 = 5_000;
const HOUR: u64 = 3_600_000;

fn since(away_since_ms: u64) -> Command {
    Command::Hold {
        away_since_ms: Some(away_since_ms),
    }
}

fn away(now_ms: u64) -> Event {
    Event::SessionAway { now_ms }
}

fn ends_at(ends_ms: u64) -> Event {
    Event::Held {
        blocks: true,
        ends_ms: Some(ends_ms),
    }
}

fn over() -> VpnState {
    VpnState::Stopped(VpnStopReason::WorkspaceAway)
}

#[test]
fn the_block_holds_while_away_and_the_return_ends_its_clock_and_opens_again() {
    let mut t = connected(true);
    assert_eq!(t.on(away(LEFT)), [Command::Quiet, since(LEFT)]);
    t.on(ends_at(605_000));
    assert_eq!((t.state(), t.blocking()), (AWAY, Some(true)));
    assert_eq!(t.block_ends_ms(), Some(605_000));
    assert!(t.on(LOST).is_empty(), "its loss is the session's");
    assert!(t.on(Event::RetryDue).is_empty(), "no try is spent");
    let back = t.on(Event::SessionBack);
    assert_eq!(back, [Command::Quiet, HOLD, open(EXIT)]);
    assert_eq!((t.block_ends_ms(), t.blocking()), (None, Some(true)));
}

/// Controls: tell nobody, and traffic goes out unprotected with no sign of it; block again, and
/// the end the helper gave it is undone.
#[test]
fn once_the_helper_ended_the_block_the_person_is_told_and_nothing_blocks_again() {
    let mut t = connected(true);
    after(&mut t, away(LEFT));
    let told = Command::BlockingEnded(VpnStopReason::WorkspaceAway);
    assert_eq!(
        t.on(Event::BlockEnded(Because::WorkspaceAway)),
        [Command::Quiet, told]
    );
    assert_eq!((t.state(), t.blocking()), (over(), Some(false)));
    for late in [
        Event::BlockEnded(Because::WorkspaceAway),
        away(LEFT + 1),
        Event::SessionBack,
    ] {
        assert_eq!(t.on(late), [], "the person's to do");
    }
    assert_eq!(t.state(), over());
    assert_eq!(t.on(Event::TurnOn { server: EXIT }), vec![open(EXIT)]);
}

/// The word of the end was lost with the helper's connection: its next answer says it.
#[test]
fn an_end_nobody_heard_of_is_taken_from_the_helpers_next_answer() {
    let heard = Event::Heard {
        in_force: false,
        ends_ms: None,
    };
    for answer in [BLOCKS_NOTHING, heard] {
        let mut t = connected(true);
        after(&mut t, away(LEFT));
        let told = Command::BlockingEnded(VpnStopReason::WorkspaceAway);
        assert_eq!(t.on(answer), [Command::Quiet, told]);
        assert_eq!((t.state(), t.blocking()), (over(), Some(false)));
    }
}

/// With the workspace there, only an agent the helper heard nothing of has its block ended.
#[test]
fn an_end_while_the_workspace_is_there_is_not_called_an_outage() {
    let mut t = connected(true);
    after(&mut t, LOST);
    let silent = VpnStopReason::AgentSilent;
    let told = Command::BlockingEnded(silent);
    assert_eq!(
        t.on(Event::BlockEnded(Because::AgentSilent)),
        [Command::Quiet, told]
    );
    assert_eq!(t.state(), VpnState::Stopped(silent));
}

/// Control: keep the absence across the return, and the block ends with the workspace up.
#[test]
fn a_real_return_ends_the_absence_and_the_next_one_gets_its_own() {
    let mut t = connected(true);
    after(&mut t, away(LEFT));
    after(&mut t, Event::SessionBack);
    for _ in 0..200 {
        after(&mut t, LOST);
        assert_eq!(t.away_since_ms(), None, "the workspace is up");
        t.on(Event::RetryDue);
        assert_eq!(t.blocking(), Some(true));
    }
    let commands = after(&mut t, away(HOUR));
    assert_eq!(commands, [Command::Quiet, since(HOUR)]);
}

/// Said again and again, as each failed sign-in does.
/// Control: take each word for a new absence, and the block never ends.
#[test]
fn one_absence_is_counted_from_its_beginning_however_often_it_is_said() {
    let mut t = connected(true);
    after(&mut t, away(LEFT));
    for minute in 1..10 {
        after(&mut t, away(LEFT + minute * 60_000));
        assert_eq!(t.away_since_ms(), Some(LEFT));
    }
}

/// The link dies before the session is known to be gone, which the healing of it bounds; a
/// tunnel that was down for longer was blocked for another reason.
/// Controls: count from `SessionAway`, and the limit is late; count from an old loss, and the
/// block ends the moment the session does.
#[test]
fn the_absence_counts_from_when_the_link_died() {
    let heals = crate::kernel::vpn::link_heals_for_ms();
    for (died, noticed, from) in [(LEFT, LEFT + heals - 1, LEFT), (1, HOUR, HOUR - heals)] {
        let mut t = connected(true);
        t.on(Event::StoppedCarrying { now_ms: died });
        after(&mut t, LOST);
        let commands = after(&mut t, away(noticed));
        assert_eq!(commands, [Command::Quiet, since(from)]);
    }
}

/// Refused by its exit, so only blocking, when the workspace goes too: 24 §24.1 has one limit.
/// Control: leave the helper with the block it was asked for first, and it has no clock.
#[test]
fn a_stopped_tunnels_block_ends_with_an_absence_and_not_before() {
    let mut t = connected(true);
    let refused = Event::Ended(Ending::Refused(RefuseReason::NotForYou));
    assert_eq!(after(&mut t, refused), [Command::Quiet, HOLD]);
    let commands = after(&mut t, away(LEFT));
    assert_eq!(commands, [Command::Quiet, since(LEFT)]);
    let back = after(&mut t, Event::SessionBack);
    assert_eq!(back, [Command::Quiet, HOLD], "back in time");
    after(&mut t, away(HOUR));
    t.on(Event::BlockEnded(Because::WorkspaceAway));
    assert_eq!((t.state(), t.blocking()), (over(), Some(false)));
}

#[test]
fn without_the_kill_switch_the_wait_for_the_session_has_no_limit() {
    let mut t = connected(false);
    let commands = after(&mut t, away(LEFT));
    assert_eq!(commands, vec![Command::Quiet, Command::Stop]);
    assert_eq!((t.state(), t.blocking()), (AWAY, Some(false)));
    assert_eq!(t.on(Event::SessionBack), vec![open(EXIT)]);
}

#[test]
fn a_tunnel_turned_on_while_away_opens_with_the_session() {
    let mut t = tunnel(true);
    assert!(t.on(away(LEFT)).is_empty());
    assert!(t.on(Event::TurnOn { server: EXIT }).is_empty());
    assert_eq!((t.state(), t.blocking()), (AWAY, Some(false)));
    assert_eq!(t.on(Event::SessionBack), vec![open(EXIT)]);
}

/// The workspace goes during a pause: the block that follows it has its ten minutes.
#[test]
fn a_pause_that_ends_while_away_blocks_for_ten_minutes() {
    let mut t = connected(true);
    after(
        &mut t,
        Event::Pause {
            seconds: 60,
            now_ms: LEFT,
        },
    );
    t.on(away(LEFT + 1));
    let resumed = LEFT + 60_000;
    let commands = after(&mut t, Event::Resume { now_ms: resumed });
    assert!(matches!(commands[..], [Command::Block(_)]));
    assert_eq!((t.state(), t.blocking()), (AWAY, Some(true)));
    assert_eq!(t.away_since_ms(), Some(resumed));
}

/// The helper counts in whole seconds: its answers to one clock differ by a moment.
#[test]
fn an_end_named_twice_is_shown_once() {
    let mut t = connected(true);
    t.on(away(LEFT));
    t.on(ends_at(605_000));
    let heard = |ends_ms| Event::Heard {
        in_force: true,
        ends_ms: Some(ends_ms),
    };
    t.on(heard(604_100));
    assert_eq!(t.block_ends_ms(), Some(605_000));
    t.on(heard(500_000));
    assert_eq!(t.block_ends_ms(), Some(500_000), "another clock");
}

/// Nothing blocks, and nothing carries either: the rules the tunnel ran on are gone.
/// Control: take it for no concern of a tunnel that blocks nothing, and the page says Connected.
#[test]
fn without_the_kill_switch_a_tunnel_the_helper_put_back_is_made_again() {
    let mut t = connected(false);
    let commands = t.on(Event::BlockEnded(Because::AgentSilent));
    assert_eq!(commands, [Command::Quiet, open(EXIT)]);
    assert_eq!(
        (t.state(), t.blocking()),
        (VpnState::Connecting, Some(false))
    );
}
