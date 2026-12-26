use super::*;
use citadel_internal_service_types::vpn::VpnRetryReason;
use citadel_sdk::vpn::citadel_vpn::{OnAgentGone, SendThrough};
use std::net::Ipv4Addr;

const EXIT: u64 = 9;
const OTHER: u64 = 10;

fn net(addr: &str, prefix: u8) -> IpNet {
    IpNet::new(addr.parse().unwrap(), prefix).unwrap()
}

fn grant() -> Grant {
    Grant {
        v4: Some((Ipv4Addr::new(10, 77, 0, 5), 16)),
        v6: None,
        resolvers: vec!["10.77.0.1".parse().unwrap()],
        routes: vec![net("0.0.0.0", 0)],
        mtu: 1280,
    }
}

fn tunnel(block_when_dropped: bool) -> Tunnel {
    tunnel_of(TurnedOnBy::Person, block_when_dropped)
}

fn tunnel_of(turned_on_by: TurnedOnBy, block_when_dropped: bool) -> Tunnel {
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: true,
        on_agent_gone: OnAgentGone::Hold,
        accept_overlap: false,
    };
    Tunnel::new(Want::Everything, choices, block_when_dropped, turned_on_by)
}

fn granted(local: Vec<IpNet>) -> Event {
    Event::Granted {
        grant: grant(),
        local,
    }
}

/// On, granted and applied: the tunnel carries packets.
fn connected(block_when_dropped: bool) -> Tunnel {
    connected_of(TurnedOnBy::Person, block_when_dropped)
}

fn connected_of(turned_on_by: TurnedOnBy, block_when_dropped: bool) -> Tunnel {
    let mut t = tunnel_of(turned_on_by, block_when_dropped);
    t.on(Event::TurnOn { server: EXIT });
    assert!(matches!(t.on(granted(vec![]))[..], [Command::Apply(_)]));
    assert_eq!(t.on(Event::Applied), vec![Command::Read]);
    t
}

#[test]
fn turning_on_asks_the_server_then_applies_then_reads() {
    let mut t = tunnel(true);
    let open = t.on(Event::TurnOn { server: EXIT });
    assert_eq!(
        open,
        vec![Command::Open {
            server: EXIT,
            want: Want::Everything
        }]
    );
    assert_eq!(t.state(), VpnState::Connecting);
    let t = connected(true);
    assert_eq!((t.state(), t.server()), (VpnState::Connected, Some(EXIT)));
}

#[test]
fn an_overlap_changes_nothing_until_the_person_continues() {
    let mut t = tunnel(true);
    t.on(Event::TurnOn { server: EXIT });
    assert_eq!(t.on(granted(vec![net("10.77.0.0", 24)])), vec![]);
    assert_eq!(t.state(), VpnState::AddressOverlap);
    assert!(matches!(t.on(Event::Continue)[..], [Command::Apply(_)]));
    assert_eq!(t.state(), VpnState::Connecting);
}

#[test]
fn a_lost_tunnel_is_tried_again_with_growing_waits_then_the_kill_switch_decides() {
    for (block, last, end) in [
        (true, Command::Hold, VpnState::Blocked),
        (false, Command::Stop, VpnState::Off),
    ] {
        let mut t = connected(block);
        for (attempt, &ms) in REOPEN_DELAYS_MS.iter().enumerate() {
            assert_eq!(
                t.on(Event::Ended(Ending::Lost)),
                vec![Command::RetryIn { ms }]
            );
            let attempt = attempt as u32 + 1;
            assert_eq!(
                t.state(),
                VpnState::Reconnecting {
                    attempt,
                    next_try_ms: ms,
                    because: None,
                }
            );
            assert!(matches!(t.on(Event::RetryDue)[..], [Command::Open { .. }]));
        }
        assert_eq!(t.on(Event::Ended(Ending::Lost)), vec![last]);
        assert_eq!(t.state(), end);
    }
}

/// No answer is not a no: an exit that could not ask its workspace server is asked again.
#[test]
fn an_exit_that_could_not_check_is_asked_again() {
    for ending in [
        Ending::Refused(RefuseReason::CouldNotCheck),
        Ending::Closed(CloseReason::CouldNotCheck),
    ] {
        let mut t = connected(true);
        let ms = REOPEN_DELAYS_MS[0];
        assert_eq!(t.on(Event::Ended(ending)), vec![Command::RetryIn { ms }]);
        assert_eq!(
            t.state(),
            VpnState::Reconnecting {
                attempt: 1,
                next_try_ms: ms,
                because: Some(VpnRetryReason::CouldNotCheck),
            },
            "the wait says the server could not check"
        );
    }
}

#[test]
fn a_tunnel_that_works_again_starts_its_count_over() {
    let mut t = connected(true);
    t.on(Event::Ended(Ending::Lost));
    t.on(Event::RetryDue);
    t.on(granted(vec![]));
    t.on(Event::Applied);
    assert_eq!(
        t.on(Event::Ended(Ending::Lost)),
        vec![Command::RetryIn {
            ms: REOPEN_DELAYS_MS[0]
        }]
    );
}

#[test]
fn the_servers_refusals_and_closes_stop_with_their_reason() {
    let cases = [
        (
            Ending::Refused(RefuseReason::NotForYou),
            VpnState::Stopped(VpnStopReason::NotForYou),
        ),
        (
            Ending::Refused(RefuseReason::NotOffered),
            VpnState::Stopped(VpnStopReason::NoLongerOffered),
        ),
        (
            Ending::Closed(CloseReason::NoLongerOffered),
            VpnState::Stopped(VpnStopReason::NoLongerOffered),
        ),
        (Ending::Refused(RefuseReason::OverLimit), VpnState::Limited),
        (
            Ending::PathTooNarrow,
            VpnState::Stopped(VpnStopReason::PathTooNarrow),
        ),
        (
            Ending::PathRefused(VpnPathRefusal::RelayNotAllowed {
                path: citadel_sdk::types::proto::PathKind::ServerRelay,
            }),
            VpnState::Stopped(VpnStopReason::RelayRuleClosed),
        ),
        (
            Ending::PathRefused(VpnPathRefusal::RelayNotAllowed {
                path: citadel_sdk::types::proto::PathKind::Direct,
            }),
            VpnState::Stopped(VpnStopReason::ServerHasNoVpn),
        ),
        (Ending::Closed(CloseReason::Stopped), VpnState::Off),
        (
            Ending::Closed(CloseReason::NotForYou),
            VpnState::Stopped(VpnStopReason::NotForYou),
        ),
        (
            Ending::Unusable(VpnStopReason::ServerChanged),
            VpnState::Stopped(VpnStopReason::ServerChanged),
        ),
        (
            Ending::Unusable(VpnStopReason::NoLongerOffered),
            VpnState::Stopped(VpnStopReason::NoLongerOffered),
        ),
    ];
    for (ending, state) in cases {
        let mut t = connected(true);
        assert_eq!(t.on(Event::Ended(ending)), vec![Command::Stop]);
        assert_eq!(t.state(), state);
        assert_eq!(t.server(), None);
    }
}

#[test]
fn a_pause_is_capped_puts_everything_back_and_resumes_on_the_same_server() {
    let mut t = connected(true);
    let commands = t.on(Event::Pause {
        seconds: 3_600,
        now_ms: 1_000,
    });
    let until_ms = 1_000 + u64::from(MAX_PAUSE_SECS) * 1_000;
    assert_eq!(
        commands,
        vec![Command::Stop, Command::ResumeAt { ms: until_ms }]
    );
    assert_eq!(t.state(), VpnState::Paused { until_ms });
    assert_eq!(
        t.on(Event::Resume),
        vec![Command::Open {
            server: EXIT,
            want: Want::Everything
        }]
    );
}

#[test]
fn turning_off_puts_everything_back_and_late_news_changes_nothing() {
    let mut t = connected(true);
    assert_eq!(t.on(Event::TurnOff), vec![Command::Stop]);
    assert_eq!(t.state(), VpnState::Off);
    assert_eq!(t.on(Event::Applied), vec![]);
    assert_eq!(t.on(Event::Ended(Ending::Lost)), vec![]);
    assert_eq!(t.on(Event::TurnOff), vec![], "nothing to put back");
}

#[test]
fn another_server_ends_the_tunnel_before_asking_it() {
    let mut t = connected(true);
    assert_eq!(
        t.on(Event::TurnOn { server: EXIT }),
        vec![],
        "already on it"
    );
    assert_eq!(
        t.on(Event::TurnOn { server: OTHER }),
        vec![
            Command::Stop,
            Command::Open {
                server: OTHER,
                want: Want::Everything
            }
        ]
    );
}

#[test]
fn a_changed_grant_is_asked_for_again_while_the_rules_hold() {
    let mut t = connected(true);
    assert_eq!(
        t.on(Event::Ended(Ending::GrantChanged(grant()))),
        vec![
            Command::Hold,
            Command::Open {
                server: EXIT,
                want: Want::Everything
            }
        ]
    );
    assert_eq!(t.state(), VpnState::Connecting);
}

#[path = "core_retry_tests.rs"]
mod retry;

#[path = "core_away_tests.rs"]
mod away;

#[path = "core_recovery_tests.rs"]
mod recovery;
