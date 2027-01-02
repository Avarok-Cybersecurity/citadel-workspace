//! A tunnel for chosen networks on a real machine, Linux or macOS: the Plan, and the helper and
//! its agent in one process that a test drives and kills. The networks are documentation ones, so
//! the rules may be in force even where there is no namespace to hide in.

use std::io::BufRead;
use std::path::Path;

use citadel_vpn::{ClientChoices, Grant, IpNet, OnAgentGone, SendThrough};
use citadel_vpn_helper::engine::Engine;
use citadel_vpn_helper::os::journal_file::FileJournal;
#[cfg(target_os = "linux")]
use citadel_vpn_helper::os::linux::LinuxOs as RealOs;
#[cfg(target_os = "macos")]
use citadel_vpn_helper::os::macos::MacOs as RealOs;
use citadel_vpn_helper_client::wire::Apply;

use super::killing;

fn machine() -> RealOs {
    #[cfg(target_os = "linux")]
    return RealOs::new(Some(super::AGENT_GROUP)).unwrap();
    #[cfg(target_os = "macos")]
    return RealOs::new().unwrap();
}

/// One address in each chosen network, and one beside it that nobody chose.
pub const CHOSEN: [&str; 2] = ["198.51.100.7", "2001:db8:77::7"];
pub const BESIDE: [&str; 2] = ["198.51.101.7", "2001:db8:78::7"];

fn net(a: &str, p: u8) -> IpNet {
    IpNet::new(a.parse().unwrap(), p).unwrap()
}

pub fn apply(gone: OnAgentGone) -> Apply {
    let nets = vec![net("198.51.100.0", 24), net("2001:db8:77::", 48)];
    let grant = Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: Some("fd00:77::9".parse().unwrap()),
        routes: nets.clone(),
        resolvers: vec![],
        mtu: citadel_vpn::VPN_MTU,
        round: 0,
        records: citadel_vpn::Records::Counts,
    };
    let choices = ClientChoices {
        send_through: SendThrough::OnlyNetworks(nets),
        local_network: true,
        on_agent_gone: gone,
        accept_overlap: false,
    };
    Apply {
        plan: citadel_vpn::plan(&grant, &choices, &[]).unwrap(),
        carriers: vec![],
        tunnel: 7,
    }
}

/// `CVH_ROLE` says which part this process plays: `up` applies and waits to be told, `recover` is
/// the helper starting again, `off` the same and then turned off.
pub fn drive(role: &str, journal: &str) {
    let gone = match std::env::var("CVH_GONE").as_deref() {
        Ok("Restore") => OnAgentGone::Restore,
        _ => OnAgentGone::Hold,
    };
    let journal = FileJournal::open(Path::new(journal)).unwrap();
    let mut e = Engine::new(machine(), journal);
    let word = |held: bool| if held { "HELD" } else { "CLEAN" };
    match role {
        "recover" => {
            e.recover().unwrap();
            println!("CVH {}", word(e.is_blocking()));
        }
        "off" => {
            e.recover().unwrap();
            e.stop().unwrap();
            println!("CVH {}", word(e.is_blocking()));
        }
        "up" => {
            let mut agent = Some(e.apply(apply(gone)).expect("applies"));
            println!("CVH UP");
            for line in std::io::stdin().lock().lines() {
                match line.unwrap().as_str() {
                    "agent-gone" => {
                        agent = None;
                        e.agent_gone().unwrap();
                        println!("CVH {}", word(e.is_blocking()));
                    }
                    "die" => killing::die(),
                    other => panic!("{other}"),
                }
            }
            drop(agent);
        }
        other => panic!("unknown role {other}"),
    }
}

/// What a watcher of the physical link must see at each moment. `out(to)` sends to `to` and says
/// whether it left; `start(role, gone)` runs [`drive`] in a process of its own.
pub fn chosen_networks_never_leave_outside(
    out: impl Fn(&str) -> bool,
    start: impl Fn(&str, OnAgentGone) -> super::child::ChildProc,
) {
    let check = |chosen: bool, when: &str| {
        for to in CHOSEN {
            assert_eq!(out(to), chosen, "{to} {when}");
        }
        for to in BESIDE {
            assert!(out(to), "{to} {when}: nobody chose it");
        }
    };
    let ends = |role: &str, word: &str| {
        let mut c = start(role, OnAgentGone::Hold);
        assert_eq!(c.line(), word, "{role}");
        c.wait();
    };
    check(true, "before the VPN: the watch sees them");

    let mut c = start("up", OnAgentGone::Hold);
    assert_eq!(c.line(), "UP");
    check(false, "up");
    c.say("agent-gone");
    assert_eq!(c.line(), "HELD");
    check(false, "the agent was killed");
    c.wait();
    ends("recover", "HELD");
    check(false, "the helper restarted over the hold");
    ends("off", "CLEAN");
    check(true, "turned off");

    let mut c = start("up", OnAgentGone::Hold);
    assert_eq!(c.line(), "UP");
    c.say("die");
    c.wait();
    check(false, "the helper was killed");
    ends("recover", "HELD");
    check(false, "and restarted");
    ends("off", "CLEAN");
    check(true, "and turned off");

    let mut c = start("up", OnAgentGone::Restore);
    assert_eq!(c.line(), "UP");
    check(false, "up, to be let go");
    c.say("agent-gone");
    assert_eq!(c.line(), "CLEAN");
    check(true, "let go with the agent: the same moment can leak");
    c.wait();
}
