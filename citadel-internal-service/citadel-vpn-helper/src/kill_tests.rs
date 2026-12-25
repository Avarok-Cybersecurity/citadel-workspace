//! The kill-between-steps test (06 §6.6, 13.5): the helper is killed before every single journal
//! write and machine change of applying, holding and stopping; a new helper then starts on the
//! same machine and journal. Afterwards the machine must equal the snapshot taken before (after
//! the hold, for a Plan that holds).

use std::panic::{catch_unwind, resume_unwind, AssertUnwindSafe};

use citadel_vpn::OnAgentGone;

use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, Machine, World};
use crate::test_plan::{apply, plan_with};

const NOW: u64 = 10_000;

fn engine(world: &World) -> Engine<FakeOs, FakeJournal> {
    Engine::new(FakeOs::new(world), FakeJournal(world.clone()))
}

/// What happens before the kill, once the budget is set.
#[derive(Copy, Clone, Debug)]
enum Phase {
    Apply,
    AgentGone,
    Stop,
}

/// Runs `phase` with `budget` mutations allowed. Returns whether it was killed.
fn run(world: &World, gone: OnAgentGone, v6: bool, phase: Phase, budget: usize) -> bool {
    let plan = plan_with(gone, v6);
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let mut e = engine(world);
        let mut agent = None;
        if !matches!(phase, Phase::Apply) {
            agent = Some(e.apply(apply(plan.clone()), NOW).unwrap());
        }
        world.budget.set(Some(budget));
        match phase {
            Phase::Apply => agent = e.apply(apply(plan.clone()), NOW).ok(),
            Phase::AgentGone => {
                agent = None;
                e.agent_gone(NOW).unwrap();
            }
            Phase::Stop => e.stop().unwrap(),
        }
        world.budget.set(None);
        // Not killed: the process ends anyway, as it would when the test's agent goes away.
        drop(agent);
        drop(e);
    }));
    world.budget.set(None);
    match outcome {
        Ok(()) => false,
        // Only the fake's kill is a kill; any other panic is a failure of the code under test.
        Err(p)
            if p.downcast_ref::<String>()
                .is_some_and(|m| m.starts_with("killed before")) =>
        {
            true
        }
        Err(p) => resume_unwind(p),
    }
}

fn check_clean_after_restart(world: &World, before: &Machine, gone: OnAgentGone, why: &str) {
    let mut e = engine(world);
    let left = e.recover(NOW).unwrap();
    if gone == OnAgentGone::Hold && left.is_some() {
        let held = world.machine.borrow().clone();
        assert!(
            held.devices.is_empty() && held.routes.is_empty(),
            "{why}: {held:?}"
        );
        assert_eq!(held.dns, before.dns, "{why}");
        e.tick(NOW + 301).unwrap();
    }
    assert_eq!(*world.machine.borrow(), *before, "{why}");
    assert!(world.journal.borrow().is_none(), "{why}");
}

#[test]
fn a_helper_killed_at_any_point_leaves_a_clean_machine_after_its_restart() {
    let mut cases = 0;
    for gone in [OnAgentGone::Hold, OnAgentGone::Restore] {
        for v6 in [false, true] {
            for phase in [Phase::Apply, Phase::AgentGone, Phase::Stop] {
                for budget in 0.. {
                    let world = World::new();
                    let before = world.machine.borrow().clone();
                    let killed = run(&world, gone, v6, phase, budget);
                    let why = format!("{gone:?} v6={v6} {phase:?} killed after {budget}");
                    check_clean_after_restart(&world, &before, gone, &why);
                    cases += 1;
                    if !killed {
                        break;
                    }
                }
            }
        }
    }
    assert!(
        cases > 100,
        "only {cases} kill points: the budget never bit"
    );
}
