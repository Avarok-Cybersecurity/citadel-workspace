//! A tunnel for chosen networks on a real Mac, as root (06 §6.5): the agent killed, the helper
//! killed and restarted, the hold's end, with pf's rules in force. A Mac has no network
//! namespace, so the networks are documentation ones, routed to a link of the test's own (a feth
//! pair) where tcpdump sees what would have left. Run by the `vpn-helper` CI job.
#![cfg(target_os = "macos")]

mod common;

use std::process::Command;

use citadel_vpn::OnAgentGone;
use common::child::ChildProc;
use common::{sh, split};

const JOURNAL: &str = "/tmp/cvh-mac-split";
/// Wider than the chosen networks, so the tunnel's own routes win while it is up.
const ROUTES: [(&str, &str, &str); 2] = [
    ("-inet", "198.51.0.0/16", "172.29.8.1"),
    ("-inet6", "2001:db8::/32", "fd29:8::1"),
];

/// The system asks for an IPv6 neighbour three times, a second apart, before it uses the one
/// entered by hand, and a look is hardly longer than that.
const SETTLES_WITHIN: std::time::Duration = std::time::Duration::from_secs(10);
/// Behind the same neighbour as the networks looked at, and in none of them.
const FIRST_SENT_TO: &str = "2001:db8:1::1";

/// The helper's side. Without CVH_ROLE it does nothing.
#[test]
#[ignore]
fn child() {
    if let Ok(role) = std::env::var("CVH_ROLE") {
        split::drive(&role, JOURNAL);
    }
}

/// The link the documentation networks are routed to, its far neighbours answered by hand.
struct Link;

impl Link {
    fn up() -> Self {
        sh("ifconfig feth260 create && ifconfig feth261 create && ifconfig feth260 peer feth261");
        let link = Self;
        sh("ifconfig feth261 up && ifconfig feth260 inet 172.29.8.2/24 up && ifconfig feth260 inet6 fd29:8::2 prefixlen 64 alias");
        std::thread::sleep(std::time::Duration::from_secs(3));
        sh("arp -s 172.29.8.1 02:00:00:00:00:01 && ndp -s fd29:8::1 02:00:00:00:00:01");
        for (family, net, hop) in ROUTES {
            sh(&format!("route -n add {family} -net {net} {hop}"));
        }
        let began = std::time::Instant::now();
        while !leaves(FIRST_SENT_TO) {
            assert!(began.elapsed() < SETTLES_WITHIN, "the link carries no IPv6");
        }
        link
    }

    /// The link's addresses, neighbours and routes, for a look that saw nothing.
    fn state() -> String {
        sh("ifconfig feth260; arp -an -i feth260; ndp -an | grep feth260; netstat -rn | grep feth260; true")
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        for (family, net, hop) in ROUTES {
            let _ = Command::new("route")
                .args(["-n", "delete", family, "-net", net, hop])
                .output();
        }
        let _ = Command::new("sh")
            .args(["-c", "ifconfig feth260 destroy; ifconfig feth261 destroy"])
            .output();
    }
}

/// Sends to `to` once a second while tcpdump watches the link: it sees one, or its time ends.
fn leaves(to: &str) -> bool {
    let py = "import socket,sys\n\
        a = socket.getaddrinfo(sys.argv[1], 9999, type=socket.SOCK_DGRAM)[0]\n\
        s = socket.socket(a[0], socket.SOCK_DGRAM)\n\
        try: s.sendto(b'split', a[4])\n\
        except OSError as e: print('not sent to', sys.argv[1], e, file=sys.stderr)\n";
    let mut watch = Command::new("perl")
        .args([
            "-e",
            "alarm 4; exec @ARGV",
            "tcpdump",
            "-n",
            "-c1",
            "-i",
            "feth260",
        ])
        .arg(format!("udp port 9999 and dst host {to}"))
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap();
    loop {
        if let Some(status) = watch.try_wait().unwrap() {
            // Done with its one packet, or ended by the alarm without any.
            if !status.success() {
                println!("nothing to {to} was seen:\n{}", Link::state());
            }
            return status.success();
        }
        let sent = Command::new("python3").args(["-c", py, to]).status();
        assert!(sent.unwrap().success(), "the sender itself failed for {to}");
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
}

fn start(role: &str, gone: OnAgentGone) -> ChildProc {
    let mut cmd = Command::new(std::env::current_exe().unwrap());
    cmd.args(["--ignored", "--exact", "child", "--nocapture"])
        .arg("--test-threads=1")
        .env("CVH_ROLE", role)
        .env("CVH_GONE", format!("{gone:?}"));
    ChildProc::start(cmd, &format!("{role} ({gone:?})"))
}

#[test]
#[ignore]
fn chosen_networks_wait_for_the_tunnel_and_the_rest_is_untouched() {
    sh(&format!("rm -rf {JOURNAL} && mkdir -m 0700 {JOURNAL}"));
    let _link = Link::up();
    split::chosen_networks_never_leave_outside(leaves, start);
}

/// The page's connection to the agent is older than the rules. The same rules with that pass as pf
/// writes it by default, which keeps state, are the control: they cut it.
#[test]
#[ignore]
fn a_connection_to_this_machine_outlives_the_rules_loading() {
    use citadel_vpn::{FirewallRule, IpNet};
    use citadel_vpn_helper::core::{pf, rules::Rules};
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};

    // This machine's own addresses as the chosen network: nothing else is refused.
    let own = IpNet::new("127.0.0.0".parse().unwrap(), 8).unwrap();
    let rules = Rules {
        rules: vec![FirewallRule::OnlyByTunnel {
            networks: vec![own],
        }],
        device: None,
        carriers: vec![],
        reserved: vec![],
    };
    let anchor = pf::render(&rules).unwrap().unwrap();
    let keeps_state = anchor.replace("on lo0 all no state", "on lo0 all");
    assert_ne!(anchor, keeps_state);
    let flush = || sh(&format!("pfctl -a {} -F rules", pf::ANCHOR));
    let load = |text: &str| {
        sh(&format!(
            "pfctl -a {} -f - <<'EOF'\n{text}\nEOF",
            pf::ANCHOR
        ))
    };
    let survives = |text: &str| {
        flush();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut page = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut agent, _) = listener.accept().unwrap();
        for end in [&page, &agent] {
            end.set_read_timeout(Some(std::time::Duration::from_secs(3)))
                .unwrap();
        }
        load(text);
        let mut got = [0u8; 1];
        let said = page.write_all(b"p").is_ok() && agent.read_exact(&mut got).is_ok();
        said && agent.write_all(b"a").is_ok() && page.read_exact(&mut got).is_ok()
    };
    sh("pfctl -E 2>&1");
    let (ours, control) = (survives(&anchor), survives(&keeps_state));
    flush();
    assert!(ours, "cut by our rules");
    assert!(!control, "pf no longer cuts it: the control proves nothing");
}
