use citadel_vpn::{OnAgentGone, PlanRole};
use citadel_vpn_helper_client::wire::Refusal;

use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, Machine, World};
use crate::test_plan::{apply, plan_with};

type E = Engine<FakeOs, FakeJournal>;
/// When these applies happen; the hold tests name their own later times.
const NOW: u64 = 900;
type Change = Box<dyn Fn(&mut citadel_vpn_helper_client::wire::Apply)>;

fn engine(world: &World) -> E {
    Engine::new(FakeOs::new(world), FakeJournal(world.clone()))
}

fn machine(world: &World) -> Machine {
    world.machine.borrow().clone()
}

#[test]
fn applying_then_stopping_leaves_the_machine_as_it_was() {
    for v6 in [false, true] {
        let world = World::new();
        let before = machine(&world);
        let mut e = engine(&world);
        let up = e
            .apply(apply(plan_with(OnAgentGone::Hold, v6)), NOW)
            .unwrap();
        let on = machine(&world);
        assert_eq!(
            on.devices.get(&up.device),
            Some(&2),
            "the helper's and the agent's"
        );
        assert_eq!(
            on.dns,
            vec!["10.77.0.1".parse::<std::net::IpAddr>().unwrap()]
        );
        let rules = on.rules.as_deref().unwrap();
        assert!(rules.contains("oifname \"citvpn0\" accept"));
        assert_eq!(
            rules.contains("reject with icmpv6 type no-route"),
            !v6,
            "v6 refused when the exit has none"
        );
        e.stop().unwrap();
        drop(up);
        assert_eq!(machine(&world), before);
        assert!(world.journal.borrow().is_none());
    }
}

/// Every change to the machine comes after a journal write that has begun its step.
#[test]
fn each_step_is_journalled_before_it_is_taken() {
    let world = World::new();
    let plan = plan_with(OnAgentGone::Restore, true);
    let _up = engine(&world).apply(apply(plan.clone()), NOW).unwrap();
    let events = world.events.borrow().clone();
    let mut begun = 0usize;
    let mut changes = 0usize;
    for e in &events {
        if let Some(rest) = e.strip_prefix("save begun=") {
            begun = rest.split(' ').next().unwrap().parse().unwrap();
        } else {
            changes += 1;
            assert!(begun > 0, "{e} before any journal write");
        }
    }
    assert!(changes >= plan.steps.len() - 1, "{events:?}");
    let last = events.iter().rev().find(|e| e.starts_with("save"));
    assert!(last.unwrap().contains("Up"));
}

#[test]
fn the_kill_switch_holds_when_the_agent_goes_and_lets_go_when_the_time_is_up() {
    let world = World::new();
    let before = machine(&world);
    let mut e = engine(&world);
    let up = e
        .apply(apply(plan_with(OnAgentGone::Hold, false)), NOW)
        .unwrap();
    drop(up); // the agent died: its descriptor closed
    let left = e.agent_gone(1000).unwrap();
    assert_eq!(left.map(|d| d.as_secs()), Some(300));
    let held = machine(&world);
    assert!(held.devices.is_empty() && held.routes.is_empty() && held.addresses.is_empty());
    assert_eq!(
        held.dns, before.dns,
        "DNS is put back; the rules still block it"
    );
    let rules = held.rules.as_deref().expect("the rules stay");
    assert!(
        !rules.contains("citvpn0"),
        "nothing is allowed out by the dead device"
    );
    assert!(rules.contains("reject with icmpx type admin-prohibited"));
    assert!(
        rules.contains("203.0.113.7"),
        "the agent can still reach its server"
    );
    assert!(e.holding());
    assert_eq!(e.tick(1299).unwrap().map(|d| d.as_secs()), Some(1));
    assert_eq!(e.tick(1300).unwrap(), None);
    assert_eq!(machine(&world), before);
    assert!(world.journal.borrow().is_none());
}

#[test]
fn with_the_kill_switch_off_a_vanished_agent_restores_everything() {
    let world = World::new();
    let before = machine(&world);
    let mut e = engine(&world);
    drop(
        e.apply(apply(plan_with(OnAgentGone::Restore, false)), NOW)
            .unwrap(),
    );
    assert_eq!(e.agent_gone(1000).unwrap(), None);
    assert_eq!(machine(&world), before);
}

#[test]
fn new_carriers_change_only_the_rules() {
    let world = World::new();
    let mut e = engine(&world);
    let plan = plan_with(OnAgentGone::Hold, false);
    let first = e.apply(apply(plan.clone()), NOW).unwrap();
    world.events.borrow_mut().clear();
    let mut moved = apply(plan);
    moved.carriers = vec!["198.51.100.9".parse().unwrap()];
    let second = e.apply(moved, NOW).unwrap();
    assert_eq!(second.device, first.device);
    let events = world.events.borrow().clone();
    assert_eq!(events.len(), 2, "{events:?}");
    assert!(events[0].starts_with("save") && events[1] == "install_rules");
    let rules = machine(&world).rules.unwrap();
    assert!(rules.contains("198.51.100.9") && !rules.contains("203.0.113.7"));
}

#[test]
fn a_new_agent_takes_over_a_hold_without_a_gap_in_the_rules() {
    let world = World::new();
    let mut e = engine(&world);
    drop(
        e.apply(apply(plan_with(OnAgentGone::Hold, false)), NOW)
            .unwrap(),
    );
    e.agent_gone(1000).unwrap();
    world.events.borrow_mut().clear();
    let _up = e
        .apply(apply(plan_with(OnAgentGone::Hold, false)), NOW)
        .unwrap();
    let events = world.events.borrow().clone();
    assert!(!events.iter().any(|e| e == "remove_rules"), "{events:?}");
    assert!(!e.holding());
}

#[test]
fn a_failed_step_undoes_every_step_taken() {
    for failing in ["add_route", "set_dns", "install_rules", "add_address"] {
        let world = World::new();
        let before = machine(&world);
        *world.fail_on.borrow_mut() = Some(failing);
        let mut e = engine(&world);
        let refused = e.apply(apply(plan_with(OnAgentGone::Hold, true)), NOW);
        assert!(matches!(refused, Err(Refusal::Failed { .. })), "{failing}");
        *world.fail_on.borrow_mut() = None;
        assert_eq!(machine(&world), before, "{failing}");
        assert!(world.journal.borrow().is_none(), "{failing}");
    }
}

#[test]
fn every_refusal_changes_nothing() {
    let world = World::new();
    let mut e = engine(&world);
    let cases: Vec<(Change, Refusal)> = vec![
        (
            Box::new(|a| a.plan.role = PlanRole::Exit),
            Refusal::Plan("WrongRole".into()),
        ),
        (
            Box::new(|a| a.carriers.push("0.0.0.0".parse().unwrap())),
            Refusal::Carriers,
        ),
        (
            Box::new(|a| a.carriers.push("127.0.0.1".parse().unwrap())),
            Refusal::Carriers,
        ),
        (
            Box::new(|a| a.carriers.push("255.255.255.255".parse().unwrap())),
            Refusal::Carriers,
        ),
        (
            Box::new(|a| a.carriers = vec!["203.0.113.1".parse().unwrap(); 33]),
            Refusal::Carriers,
        ),
        (Box::new(|a| a.hold_limit_secs = 0), Refusal::HoldLimit),
        (
            Box::new(|a| a.hold_limit_secs = 24 * 3600 + 1),
            Refusal::HoldLimit,
        ),
        (
            Box::new(|a| a.plan.version = 9),
            Refusal::Plan("Version(9)".into()),
        ),
    ];
    for (change, want) in cases {
        let mut a = apply(plan_with(OnAgentGone::Hold, false));
        change(&mut a);
        assert_eq!(e.apply(a, NOW).err(), Some(want));
    }
    assert!(
        world.events.borrow().is_empty(),
        "nothing was changed or journalled"
    );
}
