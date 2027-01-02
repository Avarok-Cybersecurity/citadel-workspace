//! The .deb removed with its VPN on (06 §6.2), on a real systemd machine as root: the computer's
//! network is as it was before the VPN, or the package stays and says so. The VPN is one for
//! documentation networks alone, so the runner keeps its own connections meanwhile.
#![cfg(target_os = "linux")]

mod common;

use std::process::Command;
use std::time::Duration;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::{agent_group, socket_path, HelperClient};

use common::agent::words;
use common::child::ChildProc;
use common::package::{install, AGENT};
use common::{sh, split};

const STATE: &str = "/var/lib/citadel-vpn-helper";
const SERVICE: &str = "citadel-vpn-helper.service";
const WAIT: Duration = Duration::from_secs(10);

/// The packaged agent: turns the VPN on and keeps it.
#[test]
#[ignore]
fn child() {
    if std::env::var("CVH_ROLE").is_err() {
        return;
    }
    agent_group::put_down().unwrap();
    let apply = split::apply(OnAgentGone::Hold);
    let mut client = HelperClient::connect(socket_path().unwrap(), WAIT).unwrap();
    let _device = client.apply(7, &apply.plan, apply.carriers).unwrap();
    println!("CVH on");
    loop {
        std::thread::park();
    }
}

/// The machine's links, routes, rules, firewall and resolver, without what counts down by itself.
fn network() -> String {
    sh("ip -o link | cut -d: -f2 | sort; ip rule; ip -6 rule; \
        (ip route show table all; ip -6 route show table all) | sed 's/ expires [^ ]*//' | sort; \
        nft list ruleset | sed 's/packets [0-9]* bytes [0-9]*//'; \
        cat /etc/resolv.conf; resolvectl dns; resolvectl domain")
}

/// The VPN on, as the person who installed the package has it.
fn turned_on(before: &str) -> ChildProc {
    let installer: u32 = std::env::var("SUDO_UID").unwrap().parse().unwrap();
    let mut agent = Command::new("sh");
    agent.args(["-c", &format!("exec {}", words(installer, AGENT, "on"))]);
    let mut agent = ChildProc::start(agent, "the packaged agent");
    assert_eq!(agent.line(), "on");
    assert_ne!(network(), before, "the VPN changes the network");
    agent
}

fn settles_at(before: &str, when: &str) {
    for _ in 0..50 {
        if network() == before {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(network(), before, "{when}");
}

fn remove() -> std::process::Output {
    let mut dpkg = Command::new("dpkg");
    dpkg.args(["--purge", "citadel-agent"]).output().unwrap()
}

#[test]
#[ignore]
fn the_network_is_as_before_the_vpn_whatever_was_left_of_it() {
    let before = network();
    for left in ["on", "its agent killed", "its service stopped too"] {
        let _removed = install();
        let agent = turned_on(&before);
        if left != "on" {
            sh(&format!("kill -KILL {}", agent.id()));
            std::thread::sleep(Duration::from_secs(1));
            assert_ne!(network(), before, "{left}: blocked");
        }
        if left == "its service stopped too" {
            sh(&format!("systemctl stop {SERVICE}"));
            assert_ne!(network(), before, "{left}: still blocked");
        }
        let ran = remove();
        let said = String::from_utf8_lossy(&ran.stderr).into_owned();
        assert!(ran.status.success(), "{left}: {said}");
        // The device goes with its last descriptor, which the agent has.
        drop(agent);
        settles_at(&before, left);
        assert!(!std::path::Path::new(STATE).exists(), "{left}");
    }
}

#[test]
#[ignore]
fn a_package_whose_vpn_cannot_be_undone_stays_and_says_so() {
    let before = network();
    let _removed = install();
    let agent = turned_on(&before);
    // The helper reads nothing from a folder that others may write.
    sh(&format!(
        "systemctl kill -s KILL {SERVICE}; systemctl stop {SERVICE}; chmod 0777 {STATE}"
    ));
    let ran = remove();
    assert!(!ran.status.success());
    let said = String::from_utf8_lossy(&ran.stderr).into_owned();
    assert!(said.contains("Citadel was not removed"), "{said}");
    sh(&format!(
        "test -x {AGENT} && systemctl is-enabled {SERVICE}"
    ));

    sh(&format!("chmod 0700 {STATE}"));
    let ran = remove();
    assert!(
        ran.status.success(),
        "{}",
        String::from_utf8_lossy(&ran.stderr)
    );
    drop(agent);
    settles_at(&before, "removed at the second try");
}
