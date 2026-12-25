//! The root tests' machine: a network namespace with one "physical" link to a second namespace
//! that counts what arrives, and a private copy of /etc so DNS changes never touch the runner's.
//! Linux, as root, on a GitHub-hosted runner only (the `vpn_helper_root` job). Nothing here runs
//! on a developer's machine: every test that uses it is #[ignore].
#![allow(dead_code)]

pub mod killing;

/// A helper process this test started, ended however the test ends (a failed assertion included),
/// so no helper outlives its test.
pub struct Running(pub std::process::Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

use std::io::{BufRead, BufReader, Write};
use std::net::IpAddr;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

use citadel_vpn::{ClientChoices, Grant, IpNet, OnAgentGone, Plan, SendThrough};
use citadel_vpn_helper_client::wire::Apply;

pub const CLIENT: &str = "cvh-c";
pub const NET: &str = "cvh-n";
pub const ETC: &str = "/tmp/cvh-etc";
pub const JOURNAL: &str = "/tmp/cvh-journal";
pub const CARRIER: &str = "10.200.0.53";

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
/// to its carrier, and, separately, those that are.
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
    sh(&format!("{c} ip link set lo up && {c} ip addr add 10.200.0.2/24 dev vc && {c} ip addr add fd20::2/64 dev vc nodad && {c} ip link set vc up"));
    sh(&format!("{n} ip link set lo up && {n} ip addr add 10.200.0.1/24 dev vn && {n} ip addr add fd20::1/64 dev vn nodad && {n} ip link set vn up"));
    default_routes();
    let watch = format!(
        "table inet watch {{ chain c {{ type filter hook prerouting priority -300; policy accept;\n\
         iifname \"vn\" ip daddr {CARRIER} counter name carrier\n\
         iifname \"vn\" ip saddr 10.200.0.2 ip daddr != {CARRIER} counter name leak\n\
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
    // The last two are sent bound to the physical link, as the agent's sockets are (06 §6.4) and
    // as a browser's WebRTC may: only the carrier may leave that way.
    let py = r#"import socket
def send(fam, host, port, bind=None):
    try:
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
send(socket.AF_INET, "10.200.0.53", 443, b"vc")
"#;
    let _ = Command::new("ip")
        .args(["netns", "exec", CLIENT, "python3", "-c", py])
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
        hold_limit_secs: 30,
    }
}

/// This test binary again, inside the client's namespace with the private /etc, running the
/// `child` test with `role`.
pub struct ChildProc {
    pub child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

/// `exe` inside the client's namespace, with the private /etc and without systemd-resolved.
pub fn in_client(exe: &std::path::Path) -> Command {
    let wrap = format!(
        "mount --bind {ETC} /etc && (mount -t tmpfs tmpfs /run/systemd/resolve 2>/dev/null || true) && exec \"$0\" \"$@\""
    );
    let mut cmd = Command::new("ip");
    cmd.args([
        "netns",
        "exec",
        CLIENT,
        "unshare",
        "--mount",
        "--propagation",
        "private",
        "sh",
        "-c",
        &wrap,
    ])
    .arg(exe);
    cmd
}

pub fn spawn(role: &str, gone: OnAgentGone) -> ChildProc {
    let exe = std::env::current_exe().unwrap();
    let mut child = in_client(&exe)
        .args([
            "--ignored",
            "--exact",
            "child",
            "--nocapture",
            "--test-threads=1",
        ])
        .env("CVH_ROLE", role)
        .env("CVH_GONE", format!("{gone:?}"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("spawns");
    let stdin = child.stdin.take().unwrap();
    let stdout = BufReader::new(child.stdout.take().unwrap());
    ChildProc {
        child,
        stdin,
        stdout,
    }
}

impl ChildProc {
    /// The next protocol line (`CVH <word>`), skipping the test harness's own output.
    pub fn line(&mut self) -> String {
        let mut l = String::new();
        loop {
            l.clear();
            if self.stdout.read_line(&mut l).unwrap() == 0 {
                return "EOF".into();
            }
            if let Some(word) = l.trim().strip_prefix("CVH ") {
                return word.to_owned();
            }
        }
    }

    pub fn say(&mut self, word: &str) {
        let _ = writeln!(self.stdin, "{word}");
    }

    pub fn wait(mut self) {
        let _ = self.child.wait();
    }
}
