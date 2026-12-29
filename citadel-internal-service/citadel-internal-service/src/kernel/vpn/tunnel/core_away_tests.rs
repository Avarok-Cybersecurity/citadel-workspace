//! The workspace server lost and back (docs/plans/vpn/24 §24.1): no try is spent while it is
//! away, and the block stays until the tunnel is up again or the person turns it off.

use super::*;

const AWAY: VpnState = VpnState::Reconnecting {
    attempt: 0,
    next_try_ms: 0,
    because: Some(VpnRetryReason::ServerAway),
};

fn over() -> VpnState {
    VpnState::Stopped(VpnStopReason::NothingInForce)
}

#[test]
fn the_block_holds_while_away_and_the_return_opens_again_over_it() {
    let mut t = connected(true);
    assert_eq!(t.on(Event::SessionAway), [Command::Quiet, HOLD]);
    t.on(BLOCKS);
    assert_eq!((t.state(), t.blocking()), (AWAY, Some(true)));
    assert!(t.on(LOST).is_empty(), "its loss is the session's");
    assert!(t.on(Event::RetryDue).is_empty(), "no try is spent");
    let back = t.on(Event::SessionBack);
    assert_eq!(back, [Command::Quiet, open(EXIT)]);
    assert_eq!(t.blocking(), Some(true));
}

/// Said again and again, as each failed sign-in does, with the helper answering every few seconds.
#[test]
fn no_absence_ends_the_block_however_long_it_lasts_and_however_often_it_is_said() {
    for turned_on_by in [TurnedOnBy::Person, TurnedOnBy::StartUpFile] {
        let mut t = connected_of(turned_on_by, true);
        after(&mut t, Event::SessionAway);
        for _ in 0..1_000 {
            let again = after(&mut t, Event::SessionAway);
            assert_eq!(again, [Command::Quiet], "nothing is put back");
            assert_eq!(t.on(Event::Heard { in_force: true }), []);
            assert_eq!((t.state(), t.blocking()), (AWAY, Some(true)));
        }
        after(&mut t, Event::SessionBack);
        comes_up(&mut t);
    }
}

/// Nobody told the agent who took it away: it says so, and turns nothing on by itself.
#[test]
fn a_block_that_is_not_there_any_more_is_told_and_only_the_person_turns_it_on() {
    for answer in [BLOCKS_NOTHING, Event::Heard { in_force: false }] {
        let mut t = connected(true);
        after(&mut t, Event::SessionAway);
        let told = Command::Exposed(VpnStopReason::NothingInForce);
        assert_eq!(t.on(answer.clone()), [Command::Quiet, told]);
        assert_eq!((t.state(), t.blocking()), (over(), Some(false)));
        for late in [answer, Event::SessionAway, Event::SessionBack] {
            assert_eq!(t.on(late), [], "said once, and the person's to do");
        }
        assert_eq!(t.state(), over());
        assert_eq!(t.on(Event::TurnOn { server: EXIT }), vec![open(EXIT)]);
    }
}

/// The same while the workspace is there.
#[test]
fn a_block_that_is_gone_while_the_tunnel_is_tried_again_is_told_too() {
    let mut t = connected(true);
    after(&mut t, LOST);
    let told = Command::Exposed(VpnStopReason::NothingInForce);
    let gone = t.on(Event::Heard { in_force: false });
    assert_eq!(gone, [Command::Quiet, told]);
    assert_eq!(t.state(), over());
}

/// Refused by its exit, so only blocking, when the workspace goes too.
#[test]
fn a_stopped_tunnels_block_outlasts_an_absence_and_the_return() {
    let mut t = connected(true);
    let refused = Event::Ended(Ending::Refused(RefuseReason::NotForYou));
    assert_eq!(after(&mut t, refused), [Command::Quiet, HOLD]);
    let stopped = VpnState::Stopped(VpnStopReason::NotForYou);
    for _ in 0..3 {
        for event in [Event::SessionAway, Event::SessionBack] {
            assert_eq!(after(&mut t, event), []);
            assert_eq!((t.state(), t.blocking()), (stopped, Some(true)));
        }
    }
}

#[test]
fn without_the_kill_switch_the_wait_for_the_session_blocks_nothing() {
    let mut t = connected(false);
    let commands = after(&mut t, Event::SessionAway);
    assert_eq!(commands, vec![Command::Quiet, Command::Stop]);
    assert_eq!((t.state(), t.blocking()), (AWAY, Some(false)));
    assert_eq!(t.on(Event::SessionBack), vec![open(EXIT)]);
}

#[test]
fn a_tunnel_turned_on_while_away_opens_with_the_session() {
    let mut t = tunnel(true);
    assert!(t.on(Event::SessionAway).is_empty());
    assert!(t.on(Event::TurnOn { server: EXIT }).is_empty());
    assert_eq!((t.state(), t.blocking()), (AWAY, Some(false)));
    assert_eq!(t.on(Event::SessionBack), vec![open(EXIT)]);
}

/// The workspace goes during a pause.
#[test]
fn a_pause_that_ends_while_away_blocks_until_the_return() {
    let mut t = connected(true);
    let pause = Event::Pause {
        seconds: 60,
        now_ms: 5_000,
    };
    after(&mut t, pause);
    t.on(Event::SessionAway);
    let commands = after(&mut t, Event::Resume);
    assert!(matches!(commands[..], [Command::Block(_)]));
    assert_eq!((t.state(), t.blocking()), (AWAY, Some(true)));
    let back = t.on(Event::SessionBack);
    assert_eq!(back, [Command::Quiet, open(EXIT)]);
}

/// Nothing blocks, and nothing carries either: the rules the tunnel ran on are gone.
#[test]
fn without_the_kill_switch_a_tunnel_the_helper_put_back_is_made_again() {
    let mut t = connected(false);
    let commands = t.on(Event::TookForDead);
    assert_eq!(commands, [Command::Quiet, open(EXIT)]);
    assert_eq!(
        (t.state(), t.blocking()),
        (VpnState::Connecting, Some(false))
    );
}
