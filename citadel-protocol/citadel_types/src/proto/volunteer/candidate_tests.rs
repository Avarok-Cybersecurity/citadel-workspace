use std::time::Duration;

use super::*;
use crate::proto::{
    DrainReason, PathClass, PathClasses, PathHealth, PathMeasurement, RankedPath, TrafficClass,
};

fn measured() -> PathMeasurement {
    PathMeasurement {
        rtt: Some(Duration::from_millis(31)),
        loss_pct: Some(0.5),
        samples: 9,
        measured_for: Duration::from_secs(20),
        ..PathMeasurement::NONE
    }
}

fn route(granted: &[PathClass], measurement: PathMeasurement) -> TunnelRoute {
    TunnelRoute {
        granted: PathClasses::of(granted),
        measurement,
        closing: false,
    }
}

const MSG_MEDIA: &[PathClass] = &[PathClass::Control, PathClass::Msg, PathClass::Media];

#[test]
fn the_candidate_carries_the_route_s_own_measurement_untouched() {
    let view = volunteer_view(
        &route(MSG_MEDIA, measured()),
        PathClasses::ALL,
        TrafficClass::Reliable,
    )
    .unwrap();
    assert_eq!(
        (view.path, view.health, view.measurement),
        (RankedPath::Volunteer, PathHealth::Working, measured())
    );
}

#[test]
fn an_unmeasured_route_stays_unmeasured() {
    let none = route(MSG_MEDIA, PathMeasurement::NONE);
    let view = volunteer_view(&none, PathClasses::ALL, TrafficClass::Reliable).unwrap();
    assert_eq!(view.measurement, PathMeasurement::NONE);
}

#[test]
fn media_rides_only_when_the_volunteer_granted_it() {
    let no_media = route(&[PathClass::Control, PathClass::Msg], measured());
    assert!(volunteer_view(&no_media, PathClasses::ALL, TrafficClass::Unreliable).is_none());
    assert!(volunteer_view(&no_media, PathClasses::ALL, TrafficClass::Reliable).is_some());
}

#[test]
fn a_class_the_plan_keeps_off_peer_relay_never_rides_it() {
    let plan = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
    let full = route(MSG_MEDIA, measured());
    assert!(volunteer_view(&full, plan, TrafficClass::Unreliable).is_none());
    assert!(volunteer_view(&full, PathClasses::NONE, TrafficClass::Reliable).is_none());
}

#[test]
fn a_volunteer_winding_down_drains_its_route_and_skips_the_dwell() {
    let mut closing = route(MSG_MEDIA, measured());
    closing.closing = true;
    let view = volunteer_view(&closing, PathClasses::ALL, TrafficClass::Reliable).unwrap();
    let draining = PathHealth::Draining(DrainReason::VolunteerWithdrawing);
    assert_eq!(view.health, draining);
    assert!(bypasses_dwell(draining));
}

#[test]
fn nothing_else_skips_the_dwell() {
    assert!(!bypasses_dwell(PathHealth::Working));
    assert!(!bypasses_dwell(PathHealth::Failed));
    for why in [
        DrainReason::RelayShuttingDown,
        DrainReason::CapReached,
        DrainReason::PolicyChange,
    ] {
        assert!(!bypasses_dwell(PathHealth::Draining(why)));
    }
}
