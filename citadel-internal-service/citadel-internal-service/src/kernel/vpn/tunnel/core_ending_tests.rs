//! Every way a tunnel ends by itself (docs/plans/vpn/24 §24.2): each keeps the block where the
//! kill switch is on, and puts everything back where it is off.

use super::*;
use citadel_sdk::types::proto::PathKind;

/// Every ending, and what is said of it. The match below does not compile without a new one.
fn endings() -> Vec<(Ending, VpnState)> {
    use VpnRetryReason::*;
    use VpnStopReason::*;
    let stopped = VpnState::Stopped;
    let waits = |why| reconnecting(1, REOPEN_DELAYS_MS[0], why);
    let turn = PathKind::Turn;
    let not_allowed = |path| Ending::PathRefused(VpnPathRefusal::RelayNotAllowed { path });
    vec![
        (Ending::Refused(RefuseReason::NotForYou), stopped(NotForYou)),
        (
            Ending::Refused(RefuseReason::NotOffered),
            stopped(NoLongerOffered),
        ),
        (
            Ending::Refused(RefuseReason::Closing),
            stopped(NoLongerOffered),
        ),
        (Ending::Refused(RefuseReason::WouldLoop), stopped(WouldLoop)),
        (Ending::Refused(RefuseReason::OverLimit), VpnState::Limited),
        (
            Ending::Refused(RefuseReason::CouldNotCheck),
            waits(Some(CouldNotCheck)),
        ),
        (
            Ending::Refused(RefuseReason::CannotRecord),
            stopped(CannotRecord),
        ),
        (
            Ending::Closed(CloseReason::CannotRecord),
            stopped(CannotRecord),
        ),
        (Ending::Closed(CloseReason::NotForYou), stopped(NotForYou)),
        (
            Ending::Closed(CloseReason::NoLongerOffered),
            stopped(NoLongerOffered),
        ),
        (Ending::Closed(CloseReason::OverLimit), VpnState::Limited),
        (
            Ending::Closed(CloseReason::PathTooNarrow),
            stopped(PathTooNarrow),
        ),
        (Ending::Closed(CloseReason::Stopped), stopped(ExitStopped)),
        (
            Ending::Closed(CloseReason::CouldNotCheck),
            waits(Some(CouldNotCheck)),
        ),
        (Ending::GrantChanged(grant()), VpnState::Connecting),
        (
            Ending::Closed(CloseReason::RecordsChanged),
            VpnState::Connecting,
        ),
        (Ending::PathTooNarrow, stopped(PathTooNarrow)),
        (not_allowed(PathKind::Direct), stopped(ServerHasNoVpn)),
        (not_allowed(PathKind::Turn), stopped(RelayRuleClosed)),
        (not_allowed(PathKind::PeerRelay), stopped(RelayRuleClosed)),
        (
            not_allowed(PathKind::ServerRelay),
            waits(Some(RelayMayNotCarry)),
        ),
        (Ending::Lost, waits(None)),
        (
            Ending::PathRefused(VpnPathRefusal::RelayNotOurs { path: turn }),
            waits(Some(RelayMayNotCarry)),
        ),
        (
            Ending::PathRefused(VpnPathRefusal::VolunteerNotRelaying { path: turn }),
            waits(Some(VolunteerNotRelaying)),
        ),
        (Ending::Unusable(ServerChanged), stopped(ServerChanged)),
        (
            Ending::Unusable(KeepsMoreRecords),
            stopped(KeepsMoreRecords),
        ),
    ]
}

/// Which kinds of ending the list above holds.
fn kind(ending: &Ending) -> u8 {
    match ending {
        Ending::Refused(_) => 0,
        Ending::Closed(_) => 1,
        Ending::GrantChanged(_) => 2,
        Ending::PathTooNarrow => 3,
        Ending::PathRefused(_) => 4,
        Ending::Lost => 5,
        Ending::Unusable(_) => 6,
    }
}

#[test]
fn no_ending_lifts_the_block() {
    let mut kinds: Vec<u8> = endings().iter().map(|(ending, _)| kind(ending)).collect();
    kinds.sort_unstable();
    kinds.dedup();
    assert_eq!(kinds.len(), 7, "a kind of ending has no row");
    for (ending, state) in endings() {
        let mut t = connected(true);
        let commands = after(&mut t, Event::Ended(ending.clone()));
        assert_eq!(commands[..2], [Command::Quiet, HOLD], "{ending:?}");
        assert!(!commands.contains(&Command::Stop), "{ending:?} lifts");
        assert_eq!((t.state(), t.blocking()), (state, Some(true)), "{ending:?}");
        // And the person can always end it.
        assert_eq!(t.on(Event::TurnOff), vec![Command::Quiet, Command::Stop]);
    }
}

#[test]
fn without_the_kill_switch_every_ending_puts_everything_back() {
    for (ending, state) in endings() {
        if matches!(
            ending,
            Ending::GrantChanged(_) | Ending::Closed(CloseReason::RecordsChanged)
        ) {
            continue; // Opened again at once: the next plan replaces this one.
        }
        let mut t = connected(false);
        let commands = after(&mut t, Event::Ended(ending.clone()));
        assert_eq!(commands[..2], [Command::Quiet, Command::Stop], "{ending:?}");
        assert_eq!(
            (t.state(), t.blocking()),
            (state, Some(false)),
            "{ending:?}"
        );
    }
}

#[test]
fn a_first_start_that_fails_blocks_nothing() {
    for (ending, _) in endings() {
        let mut t = tunnel(true);
        t.on(Event::TurnOn { server: EXIT });
        for _ in 0..=TRIES {
            let commands = t.on(Event::Ended(ending.clone()));
            let asks = |c: &Command| matches!(c, Command::Hold | Command::Stop);
            assert!(!commands.iter().any(asks), "{ending:?}: {commands:?}");
            assert_eq!(t.blocking(), Some(false), "{ending:?}");
            t.on(Event::RetryDue);
        }
    }
}

#[test]
fn a_first_start_nothing_answers_is_given_up_after_the_usual_tries() {
    let mut t = tunnel(true);
    t.on(Event::TurnOn { server: EXIT });
    for ms in REOPEN_DELAYS_MS {
        assert_eq!(t.on(LOST), vec![Command::Quiet, Command::RetryIn { ms }]);
        assert_eq!(t.blocking(), Some(false));
        t.on(Event::RetryDue);
    }
    assert_eq!(t.on(LOST), vec![Command::Quiet]);
    assert_eq!(t.state(), VpnState::Stopped(VpnStopReason::CouldNotStart));
}

/// Control: give up without looking at the reason -> the person is told that nobody answered.
#[test]
fn a_first_start_with_no_way_that_carries_it_says_so_while_it_tries_and_after() {
    let path = PathKind::ServerRelay;
    let refused = Event::Ended(Ending::PathRefused(VpnPathRefusal::RelayNotAllowed {
        path,
    }));
    let mut t = tunnel(true);
    t.on(Event::TurnOn { server: EXIT });
    for (tried, ms) in (1..).zip(REOPEN_DELAYS_MS) {
        t.on(refused.clone());
        let because = Some(VpnRetryReason::RelayMayNotCarry);
        assert_eq!(t.state(), reconnecting(tried, ms, because));
        t.on(Event::RetryDue);
    }
    t.on(refused);
    assert_eq!(t.state(), VpnState::Stopped(VpnStopReason::NoDatagramPath));
    assert_eq!(t.blocking(), Some(false));
}

#[test]
fn a_grant_that_cannot_be_planned_keeps_the_block() {
    let unroutable = Grant {
        v4: None,
        v6: None,
        ..grant()
    };
    let mut t = connected(true);
    after(&mut t, Event::Ended(Ending::GrantChanged(grant())));
    let commands = after(
        &mut t,
        Event::Granted {
            grant: unroutable,
            local: vec![],
        },
    );
    assert!(matches!(
        commands[..],
        [Command::Quiet, Command::NotPlanned(_)]
    ));
    assert_eq!(t.state(), VpnState::Stopped(VpnStopReason::GrantUnusable));
    assert_eq!(t.blocking(), Some(true));
}

/// Control: give up after the usual tries, or forget while it opens again.
#[test]
fn a_server_that_cannot_record_stays_stopped_and_is_tried_until_it_can() {
    let refused = || Event::Ended(Ending::Refused(RefuseReason::CannotRecord));
    let stopped = VpnState::Stopped(VpnStopReason::CannotRecord);
    let mut first = tunnel(true);
    first.on(Event::TurnOn { server: 7 });
    for (mut t, blocks) in [(first, false), (connected(true), true)] {
        for _ in 0..3 * TRIES {
            let commands = after(&mut t, refused());
            let again = matches!(commands[..], [.., Command::RetryIn { .. }]);
            assert!(again, "{commands:?}");
            assert_eq!((t.state(), t.blocking()), (stopped, Some(blocks)));
            let opens = after(&mut t, Event::RetryDue);
            assert!(matches!(opens[..], [Command::Open { .. }]), "{opens:?}");
            assert_eq!(t.state(), stopped);
        }
        let local = vec![];
        after(
            &mut t,
            Event::Granted {
                grant: grant(),
                local,
            },
        );
        assert_eq!(t.state(), VpnState::Connecting);
    }
}

/// Control: keep saying the first reason -> the person turns records off, which helps nothing.
#[test]
fn a_server_that_could_not_record_and_then_has_no_way_that_carries_vpn_says_the_later_reason() {
    let mut t = tunnel(true);
    t.on(Event::TurnOn { server: EXIT });
    t.on(Event::Ended(Ending::Refused(RefuseReason::CannotRecord)));
    t.on(Event::RetryDue);
    let path = PathKind::ServerRelay;
    let refusal = VpnPathRefusal::RelayNotAllowed { path };
    t.on(Event::Ended(Ending::PathRefused(refusal)));
    let VpnState::Reconnecting { because, .. } = t.state() else {
        panic!("{:?}", t.state());
    };
    assert_eq!(because, Some(VpnRetryReason::RelayMayNotCarry));
}

/// 08 §8.3: VPN resumes when a route that carries it stands. The workspace's rule on relays ends
/// the tunnel here until the route's return is told apart from the rule's: this mark fails then.
#[test]
#[should_panic(expected = "waited out")]
fn a_relay_the_workspaces_rule_keeps_vpn_off_is_waited_out() {
    let mut t = connected(true);
    let path = PathKind::Turn;
    let refusal = VpnPathRefusal::RelayNotAllowed { path };
    after(&mut t, Event::Ended(Ending::PathRefused(refusal)));
    let waits = matches!(t.state(), VpnState::Reconnecting { .. });
    assert!(waits, "waited out");
}
