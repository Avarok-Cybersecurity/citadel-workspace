//! The standby's figure on the selection's candidates: shown on the candidate naming its path,
//! never enough by itself to leave a working route, and a drained standby never chosen.

use super::*;
use crate::proto::peer::p2p_select_paths::{reachable, SelectFacts};
use citadel_types::proto::{PathRanking, PathSelector};

const BOTH: SelectFacts = SelectFacts {
    direct: true,
    turn: Some(RankedPath::OwnedRelay),
};

fn measured(rtt_ms: u64) -> PathMeasurement {
    PathMeasurement {
        rtt: Some(Duration::from_millis(rtt_ms)),
        jitter: Some(Duration::from_millis(1)),
        loss_pct: Some(0.0),
        throughput_kbps: None,
        samples: 30,
        age: Some(Duration::ZERO),
        measured_for: Duration::from_secs(60),
    }
}

/// A call on its relay at 250 ms (inside media's 300 ms floor), its warm direct standby at 20 ms.
fn call_on_turn() -> (PathView, Vec<PathView>) {
    let current = PathView {
        path: RankedPath::OwnedRelay,
        health: PathHealth::Working,
        measurement: measured(250),
    };
    let standby = StandbyView {
        leg: P2pPath::Direct,
        measurement: measured(20),
        drained: None,
    };
    let others = reachable(current.path, TrafficClass::Unreliable, BOTH, None, true);
    (current, with_standby(others, Some(standby)))
}

/// Steps a call's selector for two minutes; the first path it asks to move to.
fn first_move(cfg: &PathSwitchConfig) -> Option<RankedPath> {
    let (current, others) = call_on_turn();
    let mut selector = PathSelector::new(TrafficClass::Unreliable);
    (0..=120u64).step_by(2).find_map(|t| {
        let now = Duration::from_secs(t);
        selector
            .step(now, &current, &others, &PathRanking::OWNER_DEFAULT, cfg)
            .move_to
    })
}

#[test]
fn the_standby_figure_lands_on_the_candidate_for_its_path() {
    let (_, others) = call_on_turn();
    assert_eq!(others.len(), 1);
    assert_eq!(
        (others[0].path, others[0].measurement.rtt),
        (RankedPath::Direct, Some(Duration::from_millis(20)))
    );
    // Without a standby the candidate carries no figure.
    let plain = reachable(
        RankedPath::OwnedRelay,
        TrafficClass::Unreliable,
        BOTH,
        None,
        true,
    );
    assert_eq!(
        with_standby(plain, None)[0].measurement,
        PathMeasurement::NONE
    );
}

/// "If it works, don't fix it": a working route is not left because the standby measures
/// better, unless opportunistic upgrades are on (the control), which leave it after `min_stay`.
#[test]
fn a_better_standby_moves_a_working_route_only_when_upgrades_are_opportunistic() {
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    assert!(!cfg.opportunistic_upgrade);
    assert_eq!(first_move(&cfg), None);
    let opportunistic = PathSwitchConfig {
        opportunistic_upgrade: true,
        ..cfg
    };
    assert_eq!(first_move(&opportunistic), Some(RankedPath::Direct));
}

#[test]
fn a_drained_standby_is_never_a_candidate() {
    let standby = StandbyView {
        leg: P2pPath::Turn,
        measurement: measured(20),
        drained: Some(DrainReason::PolicyChange),
    };
    let others = reachable(RankedPath::Direct, TrafficClass::Reliable, BOTH, None, true);
    let others = with_standby(others, Some(standby));
    assert_eq!(
        others[0].health,
        PathHealth::Draining(DrainReason::PolicyChange)
    );
}

#[test]
fn the_standby_is_wanted_for_a_needed_switch_or_an_opportunistic_call() {
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    let working = PathView {
        path: RankedPath::Direct,
        health: PathHealth::Working,
        measurement: measured(40),
    };
    let need = probe_need(true, TrafficClass::Unreliable, &working, &cfg);
    assert!(need.call_held && !need.switch_needed && !need.opportunistic);
    let failed = PathView {
        health: PathHealth::Failed,
        ..working
    };
    assert!(probe_need(true, TrafficClass::Reliable, &failed, &cfg).switch_needed);
    let slow = PathView {
        measurement: measured(900),
        ..working
    };
    assert!(probe_need(true, TrafficClass::Reliable, &slow, &cfg).switch_needed);
}
