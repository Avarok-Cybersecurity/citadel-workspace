//! The root tests' machine: a network namespace with one "physical" link to a second namespace
//! that counts what arrives, and a private copy of /etc so DNS changes never touch the runner's.
//! Linux, as root, on a GitHub-hosted runner only (the `vpn_helper_root` job). Nothing here runs
//! on a developer's machine: every test that uses it is #[ignore].
#![allow(dead_code)]

#[cfg(target_os = "linux")]
pub mod agent;
#[cfg(target_os = "linux")]
pub mod borrower;
pub mod child;
pub mod killing;
#[cfg(target_os = "linux")]
pub mod killing_share;
pub mod lan;
#[cfg(target_os = "linux")]
pub mod lan_child;
#[cfg(target_os = "linux")]
pub mod lend;
#[cfg(target_os = "linux")]
pub mod package;
#[cfg(target_os = "linux")]
pub mod service;
pub mod split;

/// A helper process this test started, ended however the test ends (a failed assertion included),
/// so no helper outlives its test.
pub struct Running(pub std::process::Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

use std::net::IpAddr;
use std::process::Command;

use citadel_vpn::{ClientChoices, Grant, IpNet, OnAgentGone, Plan, SendThrough};
use citadel_vpn_helper_client::wire::Apply;

pub const CLIENT: &str = "cvh-c";
pub const NET: &str = "cvh-n";
pub const ETC: &str = "/tmp/cvh-etc";
pub const JOURNAL: &str = "/tmp/cvh-journal";
pub const CARRIER: &str = "10.200.0.53";
/// The group the agent's own sockets are made in: the installed agent's (agent.rs), and a number
/// alone where no agent is installed.
pub const AGENT_GROUP: u32 = 47_110;

pub fn sh(cmd: &str) -> String {
    let out = Command::new("sh")
        .arg("-c")
        .arg(cmd)
        .output()
        .expect("sh runs");
    assert!(
        out.status.success(),
        "{cmd}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).into_owned()
}

/// Two namespaces joined by a veth pair: the client's `vc` (10.200.0.2, fd20::2) and the
/// network's `vn` (10.200.0.1, fd20::1), which counts every packet from the client that is not
/// sent as its agent's to its carrier, and, separately, those that are. `vn` also answers for
/// every address the canaries are sent to: they are on the client's link, and a send whose
/// neighbour never answers is never transmitted, so without an answer the watch could see neither
/// a leak nor the carrier.
/// Neither end does duplicate-address detection: `vn` answers for its link-local address from the
/// first packet on, and `vc`'s link-local address is not `tentative` in the
/// first snapshot and settled in the next, and keeps its IPv6 addresses when the link is cut, as
/// its IPv4 ones are kept: a link that returns is the link that left (by default Linux flushes
/// them, and the gateway `fd20::1` is then unreachable).
pub fn setup() {
    let _ = Command::new("sh")
        .arg("-c")
        .arg(format!(
            "ip netns del {CLIENT}; ip netns del {NET}; rm -rf {ETC} {JOURNAL}"
        ))
        .status();
    sh(&format!("ip netns add {CLIENT} && ip netns add {NET}"));
    sh(&format!(
        "ip link add vc netns {CLIENT} type veth peer name vn netns {NET}"
    ));
    let c = format!("ip netns exec {CLIENT}");
    let n = format!("ip netns exec {NET}");
    sh(&format!("{c} sysctl -qw net.ipv6.conf.vc.accept_dad=0 net.ipv6.conf.vc.keep_addr_on_down=1 && {c} ip link set lo up && {c} ip addr add 10.200.0.2/24 dev vc && {c} ip addr add fd20::2/64 dev vc nodad && {c} ip link set vc up"));
    sh(&format!("{n} sysctl -qw net.ipv6.conf.vn.accept_dad=0 && {n} ip link set lo up && {n} ip addr add 10.200.0.1/24 dev vn && {n} ip addr add fd20::1/64 dev vn nodad && {n} ip link set vn up"));
    sh(&format!("{n} ip addr add 10.200.0.99/32 dev vn && {n} ip addr add 10.200.0.98/32 dev vn && {n} ip addr add {CARRIER}/32 dev vn && {n} ip addr add fd20::99/128 dev vn nodad"));
    default_routes();
    let watch = format!(
        "table inet watch {{ chain c {{ type filter hook prerouting priority -300; policy accept;\n\
         iifname \"vn\" ip daddr {CARRIER} udp dport 443 counter name carrier accept\n\
         iifname \"vn\" ip saddr 10.200.0.2 counter name leak\n\
         iifname \"vn\" ip6 saddr fd20::2 counter name leak\n }}\n counter carrier {{ }}\n counter leak {{ }}\n}}"
    );
    sh(&format!("{n} nft -f - <<'EOF'\n{watch}\nEOF"));
    sh(&format!("cp -a /etc {ETC} && mkdir -m 0700 {JOURNAL}"));
}

pub fn default_routes() {
    let c = format!("ip netns exec {CLIENT}");
    sh(&format!("{c} ip route replace default via 10.200.0.1 dev vc && {c} ip -6 route replace default via fd20::1 dev vc"));
}

pub fn teardown() {
    let _ = Command::new("sh")
        .arg("-c")
        .arg(format!(
            "ip netns del {CLIENT}; ip netns del {NET}; rm -rf {ETC} {JOURNAL}"
        ))
        .status();
}

fn counter(name: &str) -> u64 {
    let out = sh(&format!(
        "ip netns exec {NET} nft list counter inet watch {name}"
    ));
    out.split_whitespace()
        .skip_while(|w| *w != "packets")
        .nth(1)
        .and_then(|n| n.parse().ok())
        .expect("a counter")
}

/// Sends the canaries from the client (UDP to a stranger, DNS to the gateway, IPv6, the carrier)
/// and returns (leaked, reached the carrier). Sends that the rules refuse fail quietly.
pub fn canary() -> (u64, u64) {
    let (leak0, carrier0) = (counter("leak"), counter("carrier"));
    // The last three are sent bound to the physical link, as the agent's sockets are (06 §6.4) and
    // as a browser's WebRTC may: only what is made in the agent's group may leave that way,
    // whatever address it is for.
    let py = r#"import os, socket
def send(fam, host, port, bind=None, group=0):
    try:
        os.setegid(group)
        s = socket.socket(fam, socket.SOCK_DGRAM)
        if bind:
            s.setsockopt(socket.SOL_SOCKET, 25, bind)  # SO_BINDTODEVICE
        s.sendto(b"canary", (host, port))
    except OSError:
        pass
send(socket.AF_INET, "10.200.0.99", 9999)
send(socket.AF_INET, "10.200.0.1", 53)
send(socket.AF_INET6, "fd20::99", 9999)
send(socket.AF_INET, "10.200.0.98", 3478, b"vc")
send(socket.AF_INET, "10.200.0.53", 3478, b"vc")
send(socket.AF_INET, "10.200.0.53", 443, b"vc", GROUP)
"#
    .replace("GROUP", &AGENT_GROUP.to_string());
    let _ = Command::new("ip")
        .args(["netns", "exec", CLIENT, "python3", "-c", &py])
        .status();
    let _ = Command::new("ip")
        .args(["netns", "exec", CLIENT, "ping", "-c1", "-W1", "10.200.0.99"])
        .output();
    std::thread::sleep(std::time::Duration::from_millis(300));
    (counter("leak") - leak0, counter("carrier") - carrier0)
}

/// What restoring must bring back exactly.
pub fn snapshot() -> String {
    let c = format!("ip netns exec {CLIENT}");
    sh(&format!(
        "{c} ip -4 route; {c} ip -6 route | grep -v '^fe80'; {c} ip addr | grep -v valid_lft; {c} nft list ruleset; stat -c '%F %N' {ETC}/resolv.conf; cat {ETC}/resolv.conf 2>/dev/null || echo dangling"
    ))
}

pub fn plan(gone: OnAgentGone) -> Apply {
    let grant = Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: None,
        routes: vec![
            IpNet::new("0.0.0.0".parse().unwrap(), 0).unwrap(),
            IpNet::new("::".parse().unwrap(), 0).unwrap(),
        ],
        resolvers: vec!["10.77.0.1".parse().unwrap()],
        mtu: citadel_vpn::VPN_MTU,
        round: 0,
        records: citadel_vpn::Records::Counts,
    };
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: false,
        on_agent_gone: gone,
        accept_overlap: false,
    };
    let plan: Plan = citadel_vpn::plan(&grant, &choices, &[]).expect("plans");
    Apply {
        plan,
        carriers: vec![CARRIER.parse::<IpAddr>().unwrap()],
        tunnel: 7,
    }
}
