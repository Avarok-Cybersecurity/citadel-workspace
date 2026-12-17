//! Automatic selection over the simulated network (`path_selector_sim`).

use super::sim::{reliable_on_direct, Sim};
use super::*;
use crate::proto::DrainReason;
use crate::proto::RankedPath::{CloudflareTurn, Direct, OwnedRelay, ServerRelay};

#[test]
fn the_first_path_is_the_initial_selection() {
    let mut sim = reliable_on_direct();
    let step = sim.run(1);
    assert!(step.changed);
    assert_eq!(step.selection.reason, SelectReason::Initial);
    assert_eq!(step.move_to, None);
    assert!(
        !sim.run(5).changed,
        "an unchanged selection is not reported again"
    );
}

#[test]
fn a_failed_path_is_left_for_the_next_one_down() {
    let mut sim = reliable_on_direct();
    sim.run(1);
    sim.set(Direct, PathHealth::Failed);
    sim.run(2);
    assert_eq!(sim.current, OwnedRelay);
    let step = sim.last.unwrap();
    assert_eq!(
        (step.selection.path, step.selection.reason),
        (OwnedRelay, SelectReason::Failed)
    );
    // Control: with every relay failed too, the move goes further down, to the server relay.
    let mut sim = reliable_on_direct();
    sim.run(1);
    for p in [Direct, OwnedRelay, CloudflareTurn] {
        sim.set(p, PathHealth::Failed);
    }
    sim.run(2);
    assert_eq!(sim.current, ServerRelay);
}

#[test]
fn a_failed_path_is_left_for_a_working_one_up_the_list() {
    let mut sim = Sim::new(
        TrafficClass::Reliable,
        CloudflareTurn,
        &[
            (Direct, Some(20)),
            (CloudflareTurn, Some(50)),
            (ServerRelay, None),
        ],
    );
    sim.run(1);
    sim.set(CloudflareTurn, PathHealth::Failed);
    sim.run(2);
    assert_eq!(sim.current, Direct);
    // Control: while Direct is failed as well, the only way out is down.
    let mut sim = Sim::new(
        TrafficClass::Reliable,
        CloudflareTurn,
        &[
            (Direct, Some(20)),
            (CloudflareTurn, Some(50)),
            (ServerRelay, None),
        ],
    );
    sim.set(Direct, PathHealth::Failed);
    sim.run(1);
    sim.set(CloudflareTurn, PathHealth::Failed);
    sim.run(2);
    assert_eq!(sim.current, ServerRelay);
}

#[test]
fn a_better_path_coming_back_does_not_move_a_working_one() {
    let media = |cfg: PathSwitchConfig| {
        let mut sim = Sim::new(
            TrafficClass::Unreliable,
            OwnedRelay,
            &[
                (OwnedRelay, Some(30)),
                (Direct, Some(80)),
                (ServerRelay, None),
            ],
        );
        sim.cfg = cfg;
        sim.run(1);
        sim.set(OwnedRelay, PathHealth::Failed);
        sim.run(2);
        assert_eq!(sim.current, Direct);
        sim.set(OwnedRelay, PathHealth::Working);
        sim.run(60);
        sim
    };
    let sim = media(PathSwitchConfig::OWNER_DEFAULT);
    assert_eq!(sim.current, Direct, "if it works, don't fix it");
    assert_eq!(sim.last.unwrap().move_to, None);
    // Control: with opportunistic upgrades on, the better relay (30 ms vs 80 ms) is taken back.
    let sim = media(PathSwitchConfig {
        opportunistic_upgrade: true,
        ..PathSwitchConfig::OWNER_DEFAULT
    });
    assert_eq!(sim.current, OwnedRelay);
    assert_eq!(sim.last.unwrap().selection.reason, SelectReason::Upgrade);
}

#[test]
fn a_path_below_its_floor_is_left_only_once_the_breach_is_sustained() {
    let mut sim = Sim::new(
        TrafficClass::Unreliable,
        OwnedRelay,
        &[
            (OwnedRelay, Some(30)),
            (Direct, Some(60)),
            (ServerRelay, None),
        ],
    );
    sim.run(1);
    sim.set_rtt(OwnedRelay, 450); // Media's floor is 300 ms.
    sim.run(9);
    assert_eq!(sim.current, OwnedRelay, "not yet held for `sustain`");
    sim.run(3);
    assert_eq!(sim.current, Direct);
    assert_eq!(sim.last.unwrap().selection.reason, SelectReason::BelowFloor);
    // Control: a breach that clears before `sustain` moves nothing.
    let mut sim = Sim::new(
        TrafficClass::Unreliable,
        OwnedRelay,
        &[
            (OwnedRelay, Some(30)),
            (Direct, Some(60)),
            (ServerRelay, None),
        ],
    );
    sim.run(1);
    sim.set_rtt(OwnedRelay, 450);
    sim.run(9);
    sim.set_rtt(OwnedRelay, 30);
    sim.run(30);
    assert_eq!(sim.current, OwnedRelay);
}

#[test]
fn a_drained_path_is_left_and_says_why() {
    let mut sim = reliable_on_direct();
    sim.current = OwnedRelay;
    sim.run(1);
    sim.set(
        OwnedRelay,
        PathHealth::Draining(DrainReason::RelayShuttingDown),
    );
    sim.run(2);
    assert_eq!(sim.current, Direct);
    let reason = sim.last.unwrap().selection.reason;
    assert_eq!(
        reason,
        SelectReason::Drained(DrainReason::RelayShuttingDown)
    );
}
