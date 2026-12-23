use std::time::Duration;

use super::*;
use crate::proto::PathMeasurement;

const SUSTAIN: Duration = Duration::from_secs(10);

fn lossy(loss: Option<f64>, measured_for: Duration) -> PathMeasurement {
    PathMeasurement {
        loss_pct: loss,
        measured_for,
        ..PathMeasurement::NONE
    }
}

#[test]
fn loss_on_the_route_with_a_clean_leg_is_the_volunteer_s_fault() {
    let route = lossy(Some(FAULT_LOSS_PCT), SUSTAIN);
    let leg = lossy(Some(CLEAN_LEG_LOSS_PCT), SUSTAIN);
    assert!(relay_fault(&route, &leg, SUSTAIN));
}

#[test]
fn a_lossy_leg_to_the_volunteer_is_not_the_volunteer_s_fault() {
    let route = lossy(Some(20.0), SUSTAIN);
    let leg = lossy(Some(CLEAN_LEG_LOSS_PCT + 0.1), SUSTAIN);
    assert!(!relay_fault(&route, &leg, SUSTAIN));
}

#[test]
fn loss_below_the_fault_line_is_no_fault() {
    let route = lossy(Some(FAULT_LOSS_PCT - 0.1), SUSTAIN);
    assert!(!relay_fault(&route, &lossy(Some(0.0), SUSTAIN), SUSTAIN));
}

#[test]
fn unmeasured_or_brief_loss_never_convicts() {
    let clean = lossy(Some(0.0), SUSTAIN);
    assert!(!relay_fault(&lossy(None, SUSTAIN), &clean, SUSTAIN));
    assert!(!relay_fault(
        &lossy(Some(50.0), SUSTAIN),
        &lossy(None, SUSTAIN),
        SUSTAIN
    ));
    let brief = lossy(Some(50.0), SUSTAIN - Duration::from_millis(1));
    assert!(!relay_fault(&brief, &clean, SUSTAIN));
}

#[test]
fn a_volunteer_is_avoided_for_one_target_for_half_an_hour() {
    let mut avoided = AvoidedVolunteers::default();
    let now = Duration::from_secs(100);
    avoided.avoid(2, 3, now);
    assert!(avoided.avoids(2, 3, now));
    assert!(!avoided.avoids(2, 4, now), "other targets are unaffected");
    assert!(
        !avoided.avoids(5, 3, now),
        "other volunteers are unaffected"
    );
    assert!(avoided.avoids(2, 3, now + AVOID_FOR - Duration::from_millis(1)));
    assert!(!avoided.avoids(2, 3, now + AVOID_FOR));
}

#[test]
fn expired_avoidances_are_dropped() {
    let mut avoided = AvoidedVolunteers::default();
    avoided.avoid(2, 3, Duration::ZERO);
    avoided.avoid(2, 4, AVOID_FOR);
    assert_eq!(avoided.len(), 1);
}
