use super::*;
use citadel_sdk::vpn::citadel_vpn::{CloseReason, OnAgentGone, RefuseReason, SendThrough};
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

fn asked(block_when_dropped: bool) -> Asked {
    Asked {
        want: Want::Everything,
        choices: ClientChoices {
            send_through: SendThrough::All,
            local_network: true,
            on_agent_gone: OnAgentGone::Hold,
            accept_overlap: false,
        },
        block_when_dropped,
    }
}

fn tunnel(block_when_dropped: bool) -> Tunnel {
    Tunnel::new(asked(block_when_dropped), TurnedOnBy::Person)
}

fn granted(local: Vec<IpNet>) -> Event {
    Event::Granted {
        grant: grant(),
        local,
    }
}

fn open(server: u64) -> Command {
    Command::Open {
        server,
        want: Want::Everything,
    }
}

const HOLD: Command = Command::Hold {
    away_since_ms: None,
};
const BLOCKS: Event = Event::Held {
    blocks: true,
    ends_ms: None,
};
const BLOCKS_NOTHING: Event = Event::Held {
    blocks: false,
    ends_ms: None,
};
const LOST: Event = Event::Ended(Ending::Lost);

/// Granted and applied: the tunnel carries packets.
fn comes_up(t: &mut Tunnel) -> Vec<Command> {
    assert!(matches!(t.on(granted(vec![]))[..], [Command::Apply(_)]));
    let commands = t.on(Event::Applied);
    assert_eq!(commands.first(), Some(&Command::Read));
    assert_eq!(t.state(), VpnState::Connected);
    commands
}

fn connected(block_when_dropped: bool) -> Tunnel {
    connected_of(TurnedOnBy::Person, block_when_dropped)
}

fn connected_of(turned_on_by: TurnedOnBy, block_when_dropped: bool) -> Tunnel {
    let mut t = Tunnel::new(asked(block_when_dropped), turned_on_by);
    t.on(Event::TurnOn { server: EXIT });
    comes_up(&mut t);
    t
}

/// The helper's answers to what `commands` asked of it, all of them yes.
fn answered(t: &mut Tunnel, commands: &[Command]) {
    for command in commands {
        let answer = match command {
            Command::Hold { .. } | Command::Block(_) => BLOCKS,
            Command::Stop => Event::PutBack,
            _ => continue,
        };
        t.on(answer);
    }
}

/// `t` after `event`, the helper having done what was asked.
fn after(t: &mut Tunnel, event: Event) -> Vec<Command> {
    let commands = t.on(event);
    answered(t, &commands);
    commands
}

fn reconnecting(attempt: u32, next_try_ms: u32, because: Option<VpnRetryReason>) -> VpnState {
    VpnState::Reconnecting {
        attempt,
        next_try_ms,
        because,
    }
}

#[test]
fn turning_on_asks_the_server_then_applies_then_reads() {
    let mut t = tunnel(true);
    assert_eq!(t.on(Event::TurnOn { server: EXIT }), vec![open(EXIT)]);
    assert_eq!(t.state(), VpnState::Connecting);
    comes_up(&mut t);
    assert_eq!(t.server(), Some(EXIT));
    assert_eq!(t.on(Event::TurnOn { server: EXIT }), vec![], "already");
}

#[test]
fn an_overlap_changes_nothing_until_the_person_continues() {
    let mut t = tunnel(true);
    t.on(Event::TurnOn { server: EXIT });
    assert_eq!(t.on(granted(vec![net("10.77.0.0", 24)])), vec![]);
    assert_eq!(t.state(), VpnState::AddressOverlap);
    assert_eq!(t.blocking(), Some(false));
    assert!(matches!(t.on(Event::Continue)[..], [Command::Apply(_)]));
    assert_eq!(t.state(), VpnState::Connecting);
}

/// Controls: end the retries with the listed waits, and the exit's return after them is never
/// noticed; say `Blocked` at the first loss, and a short gap reads as an outage.
#[test]
fn a_tunnel_that_was_up_is_tried_again_without_end_and_blocked_after_its_usual_tries() {
    let mut t = connected(true);
    let first = REOPEN_DELAYS_MS[0];
    let hold_and_wait = vec![Command::Quiet, HOLD, Command::RetryIn { ms: first }];
    assert_eq!(t.on(LOST), hold_and_wait);
    assert_eq!(t.state(), reconnecting(1, first, None));
    t.on(Event::RetryDue);
    for tried in 1..50 {
        let ms = delay_ms(tried);
        let waits = vec![Command::Quiet, Command::RetryIn { ms }];
        assert_eq!(t.on(LOST), waits, "asked to block once");
        t.on(BLOCKS);
        let blocked = tried >= TRIES;
        assert_eq!(t.state() == VpnState::Blocked, blocked, "try {tried}");
        assert_eq!(t.blocking(), Some(true));
        assert_eq!(t.on(Event::RetryDue), vec![open(EXIT)]);
        assert_eq!(t.state() == VpnState::Blocked, blocked, "still, as it asks");
    }
    comes_up(&mut t);
    assert_eq!(t.on(LOST), hold_and_wait, "its count starts over");
}

/// Control: hold with the kill switch off, and a person who chose no block gets one.
#[test]
fn without_the_kill_switch_traffic_flows_while_the_tunnel_is_tried_again() {
    let mut t = connected(false);
    for tried in 0..20 {
        let commands = after(&mut t, LOST);
        assert_eq!(commands.contains(&Command::Stop), tried == 0);
        assert_eq!(t.blocking(), Some(false));
        assert!(matches!(t.state(), VpnState::Reconnecting { .. }));
        assert_eq!(t.on(Event::RetryDue), vec![open(EXIT)]);
    }
    comes_up(&mut t);
}

/// 24 §24.3. Control: stop before the new tunnel opens, and traffic leaves outside in between.
#[test]
fn another_server_or_setting_is_opened_over_the_block() {
    let mut t = connected(true);
    let other = t.on(Event::TurnOn { server: OTHER });
    assert_eq!(other, vec![Command::Quiet, HOLD, open(OTHER)]);
    let mut t = connected(true);
    let mut narrower = asked(true);
    narrower.choices.send_through = SendThrough::OnlyNetworks(vec![net("10.1.0.0", 16)]);
    let change = Event::Change {
        server: EXIT,
        asked: narrower,
    };
    assert_eq!(t.on(change), vec![Command::Quiet, HOLD, open(EXIT)]);
    assert_eq!(t.server(), Some(EXIT));
    let commands = t.on(granted(vec![]));
    assert!(matches!(commands[..], [Command::Apply(_)]));
}

#[path = "core_away_tests.rs"]
mod away;
#[path = "core_ending_tests.rs"]
mod ending;
#[path = "core_helper_tests.rs"]
mod helper;
#[path = "core_key_tests.rs"]
mod key;
#[path = "core_off_tests.rs"]
mod off;
#[path = "core_recovery_tests.rs"]
mod recovery;
