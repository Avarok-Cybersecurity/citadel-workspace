//! The helper on a real Linux machine, as root, inside network namespaces (13.3–13.5): a real
//! device, real routes, a real nftables table, resolv.conf in a private copy of /etc. Run by the
//! `vpn_helper_root` CI job: `sudo <this binary> --ignored --test-threads=1`.
#![cfg(target_os = "linux")]

mod common;

use std::io::BufRead;

use citadel_vpn::{IpNet, OnAgentGone};
use citadel_vpn_helper::engine::Engine;
use citadel_vpn_helper::os::journal_file::FileJournal;
use citadel_vpn_helper::os::linux::LinuxOs;

use common::child::spawn;
use common::killing::{self, Killing, KillingJournal};

use common::*;

fn gone_from_env() -> OnAgentGone {
    match std::env::var("CVH_GONE").as_deref() {
        Ok("Restore") => OnAgentGone::Restore,
        _ => OnAgentGone::Hold,
    }
}

/// The process the parent drives, inside the namespace. Without CVH_ROLE it does nothing.
#[test]
#[ignore]
fn child() {
    let Ok(role) = std::env::var("CVH_ROLE") else {
        return;
    };
    let gone = gone_from_env();
    let journal = FileJournal::open(std::path::Path::new(JOURNAL)).unwrap();
    if let Some(k) = role.strip_prefix("kill:") {
        // Dies (SIGKILL: the kernel closes everything) at the k-th change or journal write.
        let budget = killing::budget(k.parse().unwrap());
        let mut e = Engine::new(
            Killing::new(LinuxOs::new(Some(AGENT_GROUP)).unwrap(), budget.clone()),
            KillingJournal::new(journal, budget),
        );
        let up = e.apply(plan(gone)).expect("applies");
        e.stop().expect("stops");
        drop(up);
        println!("CVH DONE");
        return;
    }
    let mut e = Engine::new(LinuxOs::new(Some(AGENT_GROUP)).unwrap(), journal);
    match role.as_str() {
        "recover" => {
            e.recover().unwrap();
            println!("CVH {}", if e.is_blocking() { "HELD" } else { "CLEAN" });
        }
        "off" => {
            e.recover().unwrap();
            e.stop().unwrap();
            println!("CVH CLEAN");
        }
        "apply" => {
            let mut agent = Some(e.apply(plan(gone)).expect("applies"));
            println!("CVH UP");
            for line in std::io::stdin().lock().lines() {
                match line.unwrap().as_str() {
                    "agent-gone" => {
                        agent = None;
                        e.agent_gone().unwrap();
                        println!("CVH {}", if e.is_blocking() { "HELD" } else { "CLEAN" });
                    }
                    "stop" => {
                        e.stop().unwrap();
                        println!("CVH CLEAN");
                    }
                    "abort" => killing::die(),
                    _ => {}
                }
            }
            drop(agent);
        }
        other => panic!("unknown role {other}"),
    }
}

#[test]
#[ignore]
fn kill_between_every_pair_of_steps_leaves_the_machine_clean() {
    setup();
    let before = snapshot();
    let mut points = 0;
    for gone in [OnAgentGone::Restore, OnAgentGone::Hold] {
        for k in 0.. {
            let mut c = spawn(&format!("kill:{k}"), gone);
            let done = c.line() == "DONE";
            c.wait();
            // A tunnel that restores is put back by the start alone.
            let role = match gone {
                OnAgentGone::Restore => "recover",
                OnAgentGone::Hold => "off",
            };
            let mut r = spawn(role, gone);
            assert_eq!(r.line(), "CLEAN");
            r.wait();
            assert_eq!(snapshot(), before, "{gone:?}: killed at change {k}");
            points += 1;
            if done {
                break;
            }
        }
    }
    teardown();
    assert!(points > 20, "only {points} kill points");
}

#[test]
#[ignore]
fn nothing_leaks_while_up_when_the_agent_dies_when_the_helper_dies_or_the_link_flaps() {
    setup();
    let before = snapshot();
    let (leak, carrier) = canary();
    assert!(
        leak > 0 && carrier > 0,
        "the watch sees traffic before the VPN: {leak} {carrier}"
    );

    let mut c = spawn("apply", OnAgentGone::Hold);
    assert_eq!(c.line(), "UP");
    assert_eq!(canary(), (0, 1), "1. steady state");
    c.say("agent-gone");
    assert_eq!(c.line(), "HELD");
    assert_eq!(canary(), (0, 1), "4. the agent is killed");
    sh(&format!(
        "ip netns exec {CLIENT} ip link set vc down && ip netns exec {CLIENT} ip link set vc up"
    ));
    default_routes();
    assert_eq!(canary(), (0, 1), "6/8. the link is cut and returns");
    c.say("stop");
    assert_eq!(c.line(), "CLEAN");
    c.wait();
    assert_eq!(snapshot(), before, "3. turned off: everything is back");

    let mut c = spawn("apply", OnAgentGone::Hold);
    assert_eq!(c.line(), "UP");
    c.say("abort");
    c.wait();
    assert_eq!(
        canary(),
        (0, 1),
        "5. the helper (and its agent) killed: the rules stay"
    );
    let mut r = spawn("recover", OnAgentGone::Hold);
    assert_eq!(r.line(), "HELD");
    r.wait();
    assert_eq!(canary(), (0, 1), "5. after the helper's restart");
    let mut r = spawn("off", OnAgentGone::Hold);
    assert_eq!(r.line(), "CLEAN");
    r.wait();
    assert_eq!(snapshot(), before);
    teardown();
}

/// The negative control of the leak test: with the kill switch off, the same moment leaks, so
/// the watch can see a leak.
#[test]
#[ignore]
fn with_the_kill_switch_off_the_same_moment_leaks() {
    setup();
    let mut c = spawn("apply", OnAgentGone::Restore);
    assert_eq!(c.line(), "UP");
    c.say("agent-gone");
    assert_eq!(c.line(), "CLEAN");
    let (leak, _) = canary();
    assert!(leak > 0, "a leak the watch cannot see");
    c.wait();
    teardown();
}

/// nft's own checker parses every table the renderer writes.
#[test]
#[ignore]
fn nft_accepts_every_rendered_table() {
    use citadel_vpn::FirewallRule as R;
    use citadel_vpn_helper::core::{nft, rules::Rules};
    let resolvers = vec!["10.77.0.1".parse().unwrap(), "fd00:77::1".parse().unwrap()];
    let all = [
        vec![R::DnsOnlyTo {
            resolvers: resolvers.clone(),
        }],
        vec![
            R::DnsOnlyTo {
                resolvers: vec!["10.77.0.1".parse().unwrap()],
            },
            R::RefuseIpv6,
            R::TunnelOnly {
                local_network: true,
            },
        ],
        vec![R::TunnelOnly {
            local_network: false,
        }],
        vec![R::OnlyByTunnel {
            networks: vec![
                IpNet::new("198.51.100.0".parse().unwrap(), 24).unwrap(),
                IpNet::new("2001:db8:77::".parse().unwrap(), 48).unwrap(),
            ],
        }],
    ];
    for rules in all {
        for device in [Some("citvpn0".to_owned()), None] {
            let r = Rules {
                rules: rules.clone(),
                device,
                carriers: vec![
                    "203.0.113.7".parse().unwrap(),
                    "2001:db8::7".parse().unwrap(),
                ],
                reserved: ["10.77.0.0/16", "fd00:77::/64"]
                    .iter()
                    .filter_map(|n| n.split_once('/'))
                    .map(|(a, p)| IpNet::new(a.parse().unwrap(), p.parse().unwrap()).unwrap())
                    .collect(),
            };
            let table = nft::render(&r, Some(AGENT_GROUP)).unwrap().unwrap();
            sh(&format!("nft -c -f - <<'EOF'\n{table}\nEOF"));
        }
    }
}
