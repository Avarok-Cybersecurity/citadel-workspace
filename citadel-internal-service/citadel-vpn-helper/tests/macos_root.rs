//! The helper on a real Mac, as root (13.6): a real utun, a real route, pf's own parser on every
//! rendered anchor, the kill-between-steps test, and the caller check on code signatures. A Mac
//! has no network namespace, so nothing here takes the default route or loads blocking rules: the
//! Plan routes a documentation network only. Run by the `vpn-helper` CI job.
#![cfg(target_os = "macos")]

mod common;

use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use citadel_vpn::{ClientChoices, Grant, IpNet, OnAgentGone, SendThrough};
use citadel_vpn_helper::core::route::Route;
use citadel_vpn_helper::engine::Engine;
use citadel_vpn_helper::os::journal_file::FileJournal;
use citadel_vpn_helper::os::macos::MacOs;
use citadel_vpn_helper::ports::Os;
use citadel_vpn_helper_client::wire::{encode, Apply, Request, HELPER_PROTOCOL};
use citadel_vpn_helper_client::{status, HelperClient, HelperStatus};
use common::killing::{self, Killing, KillingJournal};
use common::sh;

const DIR: &str = "/tmp/cvh-mac";
const NET: &str = "198.51.100.0";

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn split() -> Apply {
    let net = IpNet::new(NET.parse().unwrap(), 24).unwrap();
    let grant = Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: None,
        routes: vec![net],
        resolvers: vec![],
        mtu: citadel_vpn::VPN_MTU,
    };
    let choices = ClientChoices {
        send_through: SendThrough::OnlyNetworks(vec![net]),
        local_network: true,
        on_agent_gone: OnAgentGone::Restore,
        accept_overlap: false,
    };
    Apply {
        plan: citadel_vpn::plan(&grant, &choices, &[]).unwrap(),
        carriers: vec![],
        hold_limit_secs: 30,
        tunnel: 7,
    }
}

fn machine() -> String {
    sh(&format!("netstat -rn -f inet | grep -c '^{}' || true; ifconfig -l | tr ' ' '\\n' | grep -c utun || true; ifconfig -a | grep -c 10.77.0.9 || true", "198.51.100"))
}

fn journal() -> FileJournal {
    let _ = std::fs::create_dir(DIR);
    sh(&format!("chmod 0700 {DIR}"));
    FileJournal::open(Path::new(DIR)).unwrap()
}

#[test]
#[ignore]
fn child() {
    let Ok(k) = std::env::var("CVH_KILL") else {
        return;
    };
    let b = killing::budget(k.parse().unwrap());
    let mut e = Engine::new(
        Killing::new(MacOs::new().unwrap(), b.clone()),
        KillingJournal::new(journal(), b),
    );
    let up = e.apply(split()).expect("applies");
    e.stop().expect("stops");
    drop(up);
    println!("CVH DONE");
}

#[test]
#[ignore]
fn a_split_plan_applies_on_a_real_utun_and_stops_clean() {
    let before = machine();
    let mut e = Engine::new(MacOs::new().unwrap(), journal());
    let up = e.apply(split()).unwrap();
    assert!(up.device.starts_with("utun"));
    assert!(
        sh("netstat -rn -f inet").contains(&up.device),
        "the route points at the device"
    );
    e.stop().unwrap();
    drop(up);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(machine(), before);
}

#[test]
#[ignore]
fn kill_between_every_pair_of_steps_leaves_the_mac_clean() {
    let before = machine();
    let exe = std::env::current_exe().unwrap();
    for k in 0.. {
        let out = std::process::Command::new(&exe)
            .args(["--ignored", "--exact", "child", "--nocapture"])
            .env("CVH_KILL", k.to_string())
            .output()
            .unwrap();
        let done = String::from_utf8_lossy(&out.stdout).contains("CVH DONE");
        Engine::new(MacOs::new().unwrap(), journal())
            .recover(now())
            .unwrap();
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(machine(), before, "killed at change {k}");
        if done {
            assert!(k > 3);
            break;
        }
    }
}

/// A killed helper's utun closes and takes its routes with it: undoing such a route is done.
#[test]
#[ignore]
fn undoing_a_route_whose_utun_is_gone_succeeds() {
    let dev = "utun250";
    assert!(!sh("ifconfig -l").split_whitespace().any(|d| d == dev));
    let route = Route::Tunnel {
        net: IpNet::new(NET.parse().unwrap(), 24).unwrap(),
        dev: dev.to_owned(),
    };
    MacOs::new().unwrap().remove_route(&route).unwrap();
}

/// pf's own parser (`pfctl -n`, which loads nothing) accepts every anchor the renderer writes.
#[test]
#[ignore]
fn pf_parses_every_rendered_anchor() {
    use citadel_vpn::FirewallRule as R;
    use citadel_vpn_helper::core::{pf, rules::Rules};
    let net = |a: &str, p| IpNet::new(a.parse().unwrap(), p).unwrap();
    let dns = R::DnsOnlyTo {
        resolvers: vec!["10.77.0.1".parse().unwrap(), "fd00:77::1".parse().unwrap()],
    };
    for rules in [
        vec![dns.clone()],
        vec![
            dns,
            R::RefuseIpv6,
            R::TunnelOnly {
                local_network: true,
            },
        ],
        vec![R::TunnelOnly {
            local_network: false,
        }],
        vec![R::OnlyByTunnel {
            networks: vec![net("198.51.100.0", 24), net("2001:db8:77::", 48)],
        }],
    ] {
        for device in [Some("utun9".to_owned()), None] {
            let r = Rules {
                rules: rules.clone(),
                device,
                carriers: vec![
                    "203.0.113.7".parse().unwrap(),
                    "2001:db8::7".parse().unwrap(),
                ],
                reserved: vec![net("10.77.0.0", 16), net("fd00:77::", 64)],
            };
            let anchor = pf::render(&r).unwrap().unwrap();
            sh(&format!(
                "pfctl -a {} -n -f - <<'EOF'\n{anchor}\nEOF",
                pf::ANCHOR
            ));
        }
    }
}

/// The caller check on code signatures: this test binary, ad-hoc signed by the job with the
/// identifier the callers file names, is answered; `nc`, signed by Apple, is not.
#[test]
#[ignore]
fn only_the_named_signature_is_answered() {
    // Its own journal: one another test left behind would be recovered first, and its failure
    // would read here as a missing helper.
    let run = "/tmp/cvh-mac-run";
    sh(&format!("rm -rf {run} && mkdir -m 0755 {run}"));
    std::fs::write(
        format!("{run}/callers"),
        "macos_requirement=identifier \"net.avarok.citadel-vpn-helper-test\"\n",
    )
    .unwrap();
    let sock = Path::new(run).join("helper.sock");
    let mut helper = common::Running(
        std::process::Command::new(env!("CARGO_BIN_EXE_citadel-vpn-helper"))
            .args([
                "serve",
                "--socket",
                sock.to_str().unwrap(),
                "--journal-dir",
                &format!("{run}/journal"),
                "--callers",
                &format!("{run}/callers"),
                // Any period: nothing here leaves a restore unfinished.
                "--recovery-retry-secs",
                "30",
            ])
            .spawn()
            .unwrap(),
    );
    for _ in 0..100 {
        if sock.exists() {
            break;
        }
        if let Some(exit) = helper.0.try_wait().unwrap() {
            panic!("the helper ended before listening: {exit}");
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(
        status(&sock, Duration::from_secs(5)),
        HelperStatus::Ready {
            hold_left_secs: None,
            ended: None,
        }
    );
    drop(HelperClient::connect(&sock, Duration::from_secs(5)).unwrap());
    std::thread::sleep(Duration::from_millis(300));
    // The negative control: Apple's nc is validly signed, but not as the agent.
    let frame = encode(&Request::Hello {
        protocol: HELPER_PROTOCOL,
    });
    let hex: String = frame.iter().map(|b| format!("\\x{b:02x}")).collect();
    let reply = sh(&format!(
        "printf '{hex}' | /usr/bin/nc -U -w 3 {} | wc -c",
        sock.display()
    ));
    assert_eq!(reply.trim(), "0", "nc got an answer");
    let mut raw = UnixStream::connect(&sock).unwrap();
    raw.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let _ = raw.write_all(&frame);
    let mut buf = [0u8; 8];
    let answered = raw.read(&mut buf).unwrap() > 0;
    assert!(answered, "and this binary still does");
}
