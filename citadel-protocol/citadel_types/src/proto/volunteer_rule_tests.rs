//! The owner's rule (2026-12-20): a volunteer path is selected automatically only when live
//! measurement shows it best. Reliable traffic ranks it above both relays, so each case below
//! would choose it by rank alone.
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

fn working(class: RankedPath, quality: MeasuredQuality) -> PathState {
    PathState {
        path: Candidate { class, quality },
        health: PathHealth::Working,
    }
}

/// The path in use has failed, so a replacement is needed; returns the one chosen.
fn replacement(others: &[PathState]) -> Decision {
    let failed = CurrentPath {
        state: PathState {
            path: Candidate {
                class: Direct,
                quality: MeasuredQuality::UNMEASURED,
            },
            health: PathHealth::Failed,
        },
        in_use_for: LONG,
    };
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    should_switch(
        &failed,
        others,
        TrafficClass::Reliable,
        &PathRanking::OWNER_DEFAULT,
        &cfg,
    )
}

fn chose(to: RankedPath) -> Decision {
    Decision::Switch {
        to,
        reason: SwitchReason::Failed,
    }
}

#[test]
fn a_volunteer_ranked_higher_but_measured_worse_is_not_chosen() {
    let others = [
        working(Volunteer, measured(120, None)),
        working(OwnedRelay, measured(60, None)),
    ];
    assert_eq!(replacement(&others), chose(OwnedRelay));
}

#[test]
fn an_unmeasured_volunteer_is_not_chosen() {
    let unmeasured = working(Volunteer, MeasuredQuality::UNMEASURED);
    let others = [unmeasured, working(CloudflareTurn, measured(200, None))];
    assert_eq!(replacement(&others), chose(CloudflareTurn));
    let only_server = [unmeasured, working(ServerRelay, measured(300, None))];
    assert_eq!(
        replacement(&only_server),
        chose(ServerRelay),
        "not even over the last resort"
    );
}

#[test]
fn a_volunteer_that_ties_is_not_chosen() {
    let tie = [
        working(Volunteer, measured(60, None)),
        working(OwnedRelay, measured(60, None)),
    ];
    assert_eq!(replacement(&tie), chose(OwnedRelay));
    // Better, but by less than the margins (20 % and 15 ms): still a tie for this rule.
    let close = [
        working(Volunteer, measured(50, None)),
        working(OwnedRelay, measured(60, None)),
    ];
    assert_eq!(replacement(&close), chose(OwnedRelay));
}

#[test]
fn a_volunteer_measured_best_is_chosen() {
    let others = [
        working(Volunteer, measured(40, Some(0.5))),
        working(OwnedRelay, measured(90, Some(1.0))),
        working(CloudflareTurn, measured(120, None)),
    ];
    assert_eq!(replacement(&others), chose(Volunteer));
}

#[test]
fn a_faster_volunteer_with_more_loss_is_not_chosen() {
    let others = [
        working(Volunteer, measured(40, Some(3.0))),
        working(OwnedRelay, measured(90, Some(1.0))),
    ];
    assert_eq!(replacement(&others), chose(OwnedRelay));
    let loss_unknown = [
        working(Volunteer, measured(40, None)),
        working(OwnedRelay, measured(90, Some(1.0))),
    ];
    assert_eq!(replacement(&loss_unknown), chose(OwnedRelay));
}

#[test]
fn a_volunteer_must_beat_every_other_path_not_just_one() {
    let others = [
        working(Volunteer, measured(40, None)),
        working(CloudflareTurn, measured(120, None)),
        working(OwnedRelay, measured(45, None)),
    ];
    assert_eq!(replacement(&others), chose(OwnedRelay));
    let unmeasured_rival = [
        working(Volunteer, measured(40, None)),
        working(OwnedRelay, MeasuredQuality::UNMEASURED),
    ];
    assert_eq!(
        replacement(&unmeasured_rival),
        chose(OwnedRelay),
        "a rival that cannot be shown worse keeps the volunteer out"
    );
}

#[test]
fn a_healthy_path_is_not_left_because_a_volunteer_appears() {
    let current = CurrentPath {
        state: working(CloudflareTurn, measured(150, None)),
        in_use_for: LONG,
    };
    let volunteer = [working(Volunteer, measured(20, None))];
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    assert!(!cfg.opportunistic_upgrade);
    let d = should_switch(
        &current,
        &volunteer,
        TrafficClass::Reliable,
        &PathRanking::OWNER_DEFAULT,
        &cfg,
    );
    assert_eq!(d, Decision::Stay);
}

#[test]
fn a_pin_may_still_choose_a_volunteer() {
    let view = |path, measurement| PathView {
        path,
        health: PathHealth::Working,
        measurement,
    };
    let mut selector = PathSelector::new(TrafficClass::Reliable);
    selector.pin(Volunteer);
    let current = view(CloudflareTurn, PathMeasurement::NONE);
    let others = [view(Volunteer, PathMeasurement::NONE)];
    let step = selector.step(
        LONG,
        &current,
        &others,
        &PathRanking::OWNER_DEFAULT,
        &PathSwitchConfig::OWNER_DEFAULT,
    );
    assert_eq!(
        step.move_to,
        Some(Volunteer),
        "an unmeasured volunteer, chosen by the user"
    );
}

#[test]
fn an_unmeasured_volunteer_is_not_chosen_even_alone() {
    let alone = [working(Volunteer, MeasuredQuality::UNMEASURED)];
    assert_eq!(
        replacement(&alone),
        Decision::NoAlternative {
            reason: SwitchReason::Failed
        }
    );
    let measured_alone = [working(Volunteer, measured(80, None))];
    assert_eq!(
        replacement(&measured_alone),
        chose(Volunteer),
        "measured, and nothing to beat"
    );
}
