//! The owner's rule on an opportunistic upgrade: the path in use is a usable path too, so a
//! volunteer must beat it on loss as well as round trip.
use std::time::Duration;

use crate::proto::RankedPath::*;
use crate::proto::*;

const LONG: Duration = Duration::from_secs(60);

fn measured(rtt_ms: u64, loss: Option<f64>) -> MeasuredQuality {
    MeasuredQuality {
        rtt: Some(Duration::from_millis(rtt_ms)),
        loss_pct: loss,
        jitter: None,
        held_for: LONG,
    }
}

/// A healthy current path, long in use, with opportunistic upgrade on.
fn upgrade(current: MeasuredQuality, volunteer: MeasuredQuality) -> Decision {
    let held = CurrentPath {
        state: PathState {
            path: Candidate {
                class: CloudflareTurn,
                quality: current,
            },
            health: PathHealth::Working,
        },
        in_use_for: LONG,
    };
    let others = [PathState {
        path: Candidate {
            class: Volunteer,
            quality: volunteer,
        },
        health: PathHealth::Working,
    }];
    let cfg = PathSwitchConfig {
        opportunistic_upgrade: true,
        ..PathSwitchConfig::OWNER_DEFAULT
    };
    let ranking = PathRanking::OWNER_DEFAULT;
    should_switch(&held, &others, TrafficClass::Reliable, &ranking, &cfg)
}

#[test]
fn a_faster_volunteer_that_loses_more_than_the_path_in_use_is_not_taken() {
    let decision = upgrade(measured(120, Some(0.0)), measured(40, Some(3.0)));
    assert_eq!(decision, Decision::Stay);
}

#[test]
fn a_faster_volunteer_whose_loss_is_unknown_is_not_taken_over_a_measured_path() {
    let decision = upgrade(measured(120, Some(0.0)), measured(40, None));
    assert_eq!(decision, Decision::Stay);
}

#[test]
fn a_volunteer_better_on_both_counts_is_taken() {
    let decision = upgrade(measured(120, Some(2.0)), measured(40, Some(1.0)));
    let to = Decision::Switch {
        to: Volunteer,
        reason: SwitchReason::Upgrade,
    };
    assert_eq!(decision, to);
}
