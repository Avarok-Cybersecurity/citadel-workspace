//! Leaving the server relay for a volunteer against the relay's lower bound: an established
//! upgrade, but only past the owner's rule.
use std::time::Duration;

use crate::proto::*;

fn volunteer(rtt_ms: u64, loss: Option<f64>, measured_for: Duration) -> PathMeasurement {
    PathMeasurement {
        rtt: Some(Duration::from_millis(rtt_ms)),
        loss_pct: loss,
        measured_for,
        ..PathMeasurement::NONE
    }
}

const SRTT: Option<Duration> = Some(Duration::from_millis(100));

fn long() -> Duration {
    PathSwitchConfig::OWNER_DEFAULT.sustain + Duration::from_secs(1)
}

fn beats(v: PathMeasurement) -> bool {
    volunteer_beats_relay(&v, SRTT, &PathSwitchConfig::OWNER_DEFAULT)
}

#[test]
fn a_volunteer_past_the_margins_and_losing_nothing_leaves_the_relay_on_the_owner_s_defaults() {
    const { assert!(!PathSwitchConfig::OWNER_DEFAULT.opportunistic_upgrade) };
    assert!(beats(volunteer(40, Some(0.0), long())));
}

#[test]
fn against_only_the_lower_bound_a_volunteer_must_still_clear_the_margins() {
    assert!(
        !beats(volunteer(95, Some(0.0), long())),
        "too small a saving"
    );
    assert!(
        !beats(volunteer(40, Some(0.0), Duration::ZERO)),
        "not measured long enough"
    );
}

#[test]
fn against_only_the_lower_bound_a_volunteer_must_lose_no_more() {
    assert!(
        !beats(volunteer(40, Some(0.5), long())),
        "the relay loses at least nothing"
    );
    assert!(!beats(volunteer(40, None, long())), "unmeasured loss");
}

#[test]
fn without_a_server_round_trip_or_a_measured_volunteer_nothing_moves() {
    let v = volunteer(40, Some(0.0), long());
    assert!(!volunteer_beats_relay(
        &v,
        None,
        &PathSwitchConfig::OWNER_DEFAULT
    ));
    assert!(!beats(PathMeasurement::NONE));
}
