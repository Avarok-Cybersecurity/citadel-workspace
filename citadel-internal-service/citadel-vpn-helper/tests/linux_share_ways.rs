//! The ways around a lent line, in network namespaces as root: another uplink, no uplink, a machine
//! that begins to forward for others, what comes from outside to a borrower, and IPv6.
#![cfg(target_os = "linux")]

mod common;

use std::time::Duration;

use citadel_vpn::OnAgentGone;

use common::borrower::{BORROWER, FROM, PORT};
use common::child::{spawn, ChildProc};
use common::lend::*;
use common::*;

#[test]
#[ignore]
fn child() {
    if let Ok(role) = std::env::var("CVH_ROLE") {
        lend::child(&role);
    }
}

fn lender(sh_: &str) -> String {
    sh(&format!("ip netns exec {CLIENT} {sh_}"))
}

fn outside(sh_: &str) -> String {
    sh(&format!("ip netns exec {NET} {sh_}"))
}

/// Counts what arrives at the network's side and `what` matches, before anything drops it.
fn count(name: &str, what: &str) {
    outside(&format!("nft 'add table inet seen; add counter inet seen {name}; add chain inet seen c {{ type filter hook prerouting priority -310; }}; add rule inet seen c {what} counter name {name}'"));
}

fn counted(name: &str) -> u64 {
    let shown = outside(&format!("nft list counter inet seen {name}"));
    let mut words = shown.split_whitespace().skip_while(|w| *w != "packets");
    words.nth(1).unwrap().parse().unwrap()
}

/// One datagram from the network's side, out of `from`, also when `world` answers at that port.
fn sends(from: &str, from_port: u16, to: &str, port: u16) {
    outside(&format!("python3 -c \"import socket; s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1); s.bind(('{from}',{from_port})); s.sendto(b'in',('{to}',{port}))\""));
}

/// Whether the borrower hears `from` while `sending` sends to it.
fn hears(c: &mut ChildProc, from: &str, sending: impl Fn()) -> bool {
    assert_eq!(ask(c, &format!("hears {from}")), "HEARING");
    sending();
    c.line() == "true"
}

fn lent() -> ChildProc {
    let mut c = spawn("lend", OnAgentGone::Hold);
    assert_eq!(c.line(), "READY");
    assert_eq!(ask(&mut c, "share"), "SHARED");
    c
}

/// Another way out than the one the exit was set up by.
#[test]
#[ignore]
fn another_uplink_is_followed_and_without_one_nothing_passes() {
    let _echo = world();
    sh(&format!(
        "ip link add wc netns {CLIENT} type veth peer name wn netns {NET}"
    ));
    lender("sysctl -qw net.ipv6.conf.wc.accept_dad=0");
    lender("ip addr add 10.201.0.2/24 dev wc");
    lender("ip link set wc up");
    outside("sysctl -qw net.ipv4.conf.wn.rp_filter=0");
    outside("ip addr add 10.201.0.1/24 dev wn");
    outside("ip link set wn up");
    for (name, dev) in [("first", "vn"), ("second", "wn")] {
        count(name, &format!("iifname {dev} ip daddr {OUTSIDE}"));
    }
    let before = state();
    let mut c = lent();
    assert!(reach(&mut c, OUTSIDE));
    assert!(counted("first") > 0 && counted("second") == 0);

    lender("ip route replace default via 10.201.0.1 dev wc");
    assert_eq!(ask(&mut c, "tick"), "None");
    let first = counted("first");
    assert!(reach(&mut c, OUTSIDE), "by the other uplink");
    assert!(counted("first") == first && counted("second") > 0);
    let forwards = |dev: &str| lender(&format!("sysctl -n net.ipv4.conf.{dev}.forwarding"));
    assert_eq!((forwards("vc").trim(), forwards("wc").trim()), ("0", "1"));

    lender("ip route del default");
    assert_eq!(ask(&mut c, "tick"), "None", "it waits for a way out");
    assert!(!reach(&mut c, OUTSIDE), "no uplink");
    lender("ip route add default via 10.200.0.1 dev vc");
    assert_eq!(ask(&mut c, "tick"), "None");
    assert!(reach(&mut c, OUTSIDE), "it came back");
    assert_eq!(ask(&mut c, "unshare"), "UNSHARED true");
    assert_eq!(state(), before);
    drop(c);
    teardown();
}

/// Answers come in, and nothing else: not to the port a borrower's flow leaves from, and not to a
/// borrower's address by a neighbour that routes it here.
#[test]
#[ignore]
fn nobody_outside_opens_a_connection_to_a_borrower() {
    let _echo = world();
    outside("ip addr add 198.51.100.66/32 dev vn");
    outside("ip addr add 198.51.100.8/32 dev vn");
    outside("nft 'add table ip mute; add chain ip mute i { type filter hook input priority 0; }; add rule ip mute i ip daddr 198.51.100.8 drop'");
    outside("ip route add 10.91.7.0/24 via 10.200.0.2 dev vn");
    let mut c = lent();
    assert!(reach(&mut c, OUTSIDE), "the flow is open");
    let stranger = "198.51.100.66";
    let to_the_flow = || sends(stranger, 7008, "10.200.0.2", FROM);
    assert!(!hears(&mut c, stranger, to_the_flow), "at its port");
    let to_the_borrower = || sends(stranger, 7008, BORROWER, FROM);
    assert!(!hears(&mut c, stranger, to_the_borrower), "at its address");
    // The control: the one it wrote to is heard by the same listening.
    let answer = || sends("198.51.100.8", PORT, "10.200.0.2", FROM);
    assert!(
        !reach(&mut c, "198.51.100.8"),
        "it does not answer by itself"
    );
    assert!(hears(&mut c, "198.51.100.8", answer), "its answer comes in");
    drop(c);
    teardown();
}

/// Forwarding is on for the borrowers alone, until somebody has the machine forward for others:
/// that is theirs, also after the exit, and the borrowers stay confined.
#[test]
#[ignore]
fn a_neighbour_is_forwarded_only_once_the_machine_forwards_for_others() {
    let _echo = world();
    let beyond = "198.51.100.200";
    outside(&format!("ip route add {beyond}/32 via 10.200.0.2 dev vn"));
    count("back", &format!("iifname vn ip daddr {beyond}"));
    let mut c = lent();
    let neighbour = || {
        let before = counted("back");
        sends("10.200.0.1", 7010, beyond, 7010);
        std::thread::sleep(Duration::from_millis(300));
        counted("back") > before
    };
    assert!(!neighbour(), "the lender is no router");
    lender("sysctl -qw net.ipv4.ip_forward=1");
    assert_eq!(ask(&mut c, "tick"), "None", "the exit goes on");
    assert!(neighbour(), "it is one now, by somebody's word");
    assert!(reach(&mut c, OUTSIDE));
    for closed in ["10.200.0.1", "10.200.0.2", "203.0.113.7"] {
        assert!(!reach(&mut c, closed), "{closed}");
    }
    assert_eq!(ask(&mut c, "unshare"), "UNSHARED true");
    let on = lender("sysctl -n net.ipv4.ip_forward net.ipv4.conf.vc.forwarding");
    assert_eq!(on.split_whitespace().collect::<Vec<_>>(), ["1", "1"]);
    drop(c);
    teardown();
}

#[test]
#[ignore]
fn a_firewall_that_forbids_forwarding_ends_the_exit_and_is_said() {
    let _echo = world();
    let mut c = lent();
    lender("nft 'add table ip other; add chain ip other f { type filter hook forward priority 0; policy drop; }'");
    assert_eq!(ask(&mut c, "tick"), "Some(FirewallForbids)");
    assert_eq!(ask(&mut c, "can"), "Err(FirewallForbids)");
    lender("nft delete table ip other");
    assert_eq!(ask(&mut c, "can"), "Ok(())");
    drop(c);
    teardown();
}

/// Also on a machine that forwards IPv6 for others. The control takes the table away: the same
/// packet leaves then, and the exit ends for want of its table.
#[test]
#[ignore]
fn ipv6_of_a_borrower_is_never_forwarded() {
    let _echo = world();
    count("six", "ip6 saddr fd91::2");
    let mut c = lent();
    let leaves = |c: &mut ChildProc| {
        let before = counted("six");
        assert_eq!(ask(c, "v6"), "SENT");
        std::thread::sleep(Duration::from_millis(300));
        counted("six") > before
    };
    assert!(!leaves(&mut c));
    lender("sysctl -qw net.ipv6.conf.all.forwarding=1");
    assert_eq!(ask(&mut c, "tick"), "None");
    assert!(!leaves(&mut c), "the machine is an IPv6 router");
    lender("nft delete table inet citadel_vpn");
    assert!(leaves(&mut c), "the test sees one that leaves");
    assert_eq!(ask(&mut c, "tick"), "Some(Failed)");
    drop(c);
    teardown();
}
