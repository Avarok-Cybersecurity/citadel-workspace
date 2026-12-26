//! The kill switch when only chosen networks go through the VPN (06 §6.5): they leave by the
//! tunnel or not at all, up, held and across a crash, and every other network is left alone. The
//! table in force is asked about real packets, so nothing here depends on how it is written.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::time::Duration;

use citadel_vpn::{ClientChoices, IpNet, OnAgentGone, Plan, SendThrough};

use crate::core::packet::{nft_lets_out, Out};
use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, World};
use crate::test_plan::{apply, grant, plan_with};

const CHOSEN: [&str; 2] = ["198.51.100.7", "2001:db8:77::7"];
const NEIGHBOURS: [&str; 5] = [
    "198.51.101.7",
    "192.168.1.20",
    "8.8.8.8",
    "2001:db8:78::7",
    "ff02::fb",
];

fn split(gone: OnAgentGone, nets: &[(&str, u8)]) -> Plan {
    let nets = nets
        .iter()
        .map(|(a, p)| IpNet::new(a.parse().unwrap(), *p).unwrap())
        .collect();
    let choices = ClientChoices {
        send_through: SendThrough::OnlyNetworks(nets),
        local_network: true,
        on_agent_gone: gone,
        accept_overlap: false,
    };
    citadel_vpn::plan(&grant(true), &choices, &[]).unwrap()
}

fn chosen(gone: OnAgentGone) -> Plan {
    split(gone, &[("198.51.100.0", 24), ("2001:db8:77::", 48)])
}

fn engine(world: &World) -> Engine<FakeOs, FakeJournal> {
    Engine::new(FakeOs::new(world), FakeJournal(world.clone()))
}

fn leaves(world: &World, dev: &str, to: &str, port: u16) -> bool {
    let out = Out {
        dev,
        to: to.parse().unwrap(),
        port,
        open: false,
        agent: false,
    };
    match &world.machine.borrow().rules {
        Some(table) => nft_lets_out(table, &out),
        None => true,
    }
}

/// Nothing to the chosen networks by the physical link; everything else as without the VPN.
fn assert_only_the_chosen_wait(world: &World, what: &str) {
    for port in [443, 53, 853] {
        for to in CHOSEN {
            assert!(!leaves(world, "eth0", to, port), "{to}:{port} {what}");
        }
        for to in NEIGHBOURS {
            assert!(leaves(world, "eth0", to, port), "{to}:{port} {what}");
        }
    }
}

#[test]
fn chosen_networks_leave_only_by_the_tunnel_up_and_while_held() {
    let world = World::new();
    let mut e = engine(&world);
    let _up = e.apply(apply(chosen(OnAgentGone::Hold))).unwrap();
    assert_only_the_chosen_wait(&world, "up");
    for to in CHOSEN {
        assert!(leaves(&world, "citvpn0", to, 443), "{to} in the tunnel");
    }
    assert_eq!(e.agent_gone(1000).unwrap(), Some(Duration::from_secs(300)));
    assert_only_the_chosen_wait(&world, "the agent is gone");

    let mut e = engine(&world);
    assert_eq!(e.recover(1100).unwrap(), Some(Duration::from_secs(200)));
    assert_only_the_chosen_wait(&world, "the helper restarted");
    assert_eq!(e.tick(1300).unwrap(), None);
    assert!(world.machine.borrow().rules.is_none(), "the hold ended");
}

#[test]
fn with_the_kill_switch_off_the_chosen_networks_are_let_go_with_the_agent() {
    let world = World::new();
    let mut e = engine(&world);
    let _up = e.apply(apply(chosen(OnAgentGone::Restore))).unwrap();
    assert_only_the_chosen_wait(&world, "up");
    assert_eq!(e.agent_gone(1000).unwrap(), None);
    assert!(world.machine.borrow().rules.is_none());
}

/// Killed at any change of an apply over a hold: the held networks stay blocked until the new
/// Plan is up, whichever mode it has.
#[test]
fn a_new_plan_over_a_held_split_never_opens_a_gap() {
    let news = [
        chosen(OnAgentGone::Hold),
        split(
            OnAgentGone::Hold,
            &[
                ("198.51.100.0", 24),
                ("2001:db8:77::", 48),
                ("192.0.2.0", 24),
            ],
        ),
        plan_with(OnAgentGone::Hold, true),
    ];
    for (n, new) in news.into_iter().enumerate() {
        for k in 0.. {
            let world = World::new();
            let mut e = engine(&world);
            let _up = e.apply(apply(chosen(OnAgentGone::Hold))).unwrap();
            e.agent_gone(1000).unwrap();
            world.events.borrow_mut().clear();
            world.budget.set(Some(k));
            let done = catch_unwind(AssertUnwindSafe(|| {
                drop(e.apply(apply(new.clone())));
            }))
            .is_ok();
            world.budget.set(None);
            for to in CHOSEN {
                assert!(!leaves(&world, "eth0", to, 443), "{to} plan {n} at {k}");
            }
            let removed = world.events.borrow().iter().any(|e| e == "remove_rules");
            assert!(!removed, "plan {n} at {k}");
            if done {
                break;
            }
            engine(&world).recover(1100).unwrap();
            for to in CHOSEN {
                assert!(
                    !leaves(&world, "eth0", to, 443),
                    "{to} plan {n} recovered at {k}"
                );
            }
        }
    }
}
