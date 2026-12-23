//! Leaving a working TURN route for a volunteer (§2.7): an established move on the owner's
//! defaults, but only past the owner's rule against the TURN route's own measure.
use std::time::Duration;

use crate::proto::*;

fn path(rtt_ms: u64, loss: Option<f64>, measured_for: Duration) -> PathMeasurement {
    PathMeasurement {
        rtt: Some(Duration::from_millis(rtt_ms)),
        loss_pct: loss,
        measured_for,
        ..PathMeasurement::NONE
    }
}

fn long() -> Duration {
    PathSwitchConfig::OWNER_DEFAULT.sustain + Duration::from_secs(1)
}

/// A TURN route at 100 ms that loses nothing, measured long enough.
fn turn() -> PathMeasurement {
    path(100, Some(0.0), long())
}

fn beats(volunteer: PathMeasurement) -> bool {
    volunteer_beats_turn(
        &volunteer,
        &turn(),
        RankedPath::CloudflareTurn,
        &PathSwitchConfig::OWNER_DEFAULT,
    )
}

#[test]
fn a_volunteer_past_the_margins_leaves_turn_on_the_owner_s_defaults() {
    const { assert!(!PathSwitchConfig::OWNER_DEFAULT.opportunistic_upgrade) };
    assert!(beats(path(40, Some(0.0), long())));
}

#[test]
fn a_volunteer_only_slightly_faster_than_turn_does_not_move_it() {
    // 90 ms saves 10 ms: under both the 15 ms and the 20 % margins.
    assert!(!beats(path(90, Some(0.0), long())));
}

#[test]
fn a_volunteer_must_hold_its_advantage_for_sustain() {
    assert!(!beats(path(40, Some(0.0), Duration::ZERO)));
    let just_short = PathSwitchConfig::OWNER_DEFAULT.sustain - Duration::from_millis(1);
    assert!(!beats(path(40, Some(0.0), just_short)));
}

#[test]
fn a_faster_volunteer_that_loses_more_than_turn_does_not_move_it() {
    assert!(!beats(path(40, Some(0.5), long())));
    assert!(!beats(path(40, None, long())), "unmeasured loss");
}

#[test]
fn an_unmeasured_side_moves_nothing() {
    let unmeasured = PathMeasurement::NONE;
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    let fast = path(40, Some(0.0), long());
    assert!(!volunteer_beats_turn(
        &unmeasured,
        &turn(),
        RankedPath::CloudflareTurn,
        &cfg
    ));
    assert!(!volunteer_beats_turn(
        &fast,
        &unmeasured,
        RankedPath::CloudflareTurn,
        &cfg
    ));
}

#[test]
fn our_own_relay_is_judged_by_the_same_rule() {
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    let fast = path(40, Some(0.0), long());
    assert!(volunteer_beats_turn(
        &fast,
        &turn(),
        RankedPath::OwnedRelay,
        &cfg
    ));
    assert!(!volunteer_beats_turn(
        &path(90, Some(0.0), long()),
        &turn(),
        RankedPath::OwnedRelay,
        &cfg
    ));
}
