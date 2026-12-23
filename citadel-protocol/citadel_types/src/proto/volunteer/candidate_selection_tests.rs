//! A tunnel's candidate through the real selector, on a connection whose TURN route has failed
//! (a switch is needed, so only the owner's rule stands between the volunteer and the traffic).

use std::time::Duration;

use super::*;
use crate::proto::{
    PathClass, PathClasses, PathHealth, PathMeasurement, PathRanking, PathSelector,
    PathSwitchConfig, PathView, RankedPath, TrafficClass,
};

fn measured(rtt_ms: u64, loss: f64, measured_for: Duration) -> PathMeasurement {
    PathMeasurement {
        rtt: Some(Duration::from_millis(rtt_ms)),
        loss_pct: Some(loss),
        samples: 10,
        measured_for,
        ..PathMeasurement::NONE
    }
}

/// The move the selector asks for when TURN has failed and the server relay (measured at
/// 200 ms) and the tunnel are the alternatives.
fn chosen(tunnel: PathMeasurement) -> Option<RankedPath> {
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    let route = TunnelRoute {
        granted: PathClasses::of(&[PathClass::Control, PathClass::Msg]),
        measurement: tunnel,
        closing: false,
    };
    let current = PathView {
        path: RankedPath::CloudflareTurn,
        health: PathHealth::Failed,
        measurement: PathMeasurement::NONE,
    };
    let relay = PathView {
        path: RankedPath::ServerRelay,
        health: PathHealth::Working,
        measurement: measured(200, 0.0, cfg.sustain),
    };
    let volunteer = volunteer_view(&route, PathClasses::ALL, TrafficClass::Reliable).unwrap();
    let mut selector = PathSelector::new(TrafficClass::Reliable);
    let ranking = PathRanking::OWNER_DEFAULT;
    let step = selector.step(
        Duration::ZERO,
        &current,
        &[relay, volunteer],
        &ranking,
        &cfg,
    );
    step.move_to
}

#[test]
fn an_unmeasured_tunnel_is_never_chosen_even_as_the_only_alternative() {
    assert_eq!(chosen(PathMeasurement::NONE), Some(RankedPath::ServerRelay));
}

#[test]
fn a_tunnel_measured_too_briefly_is_not_chosen() {
    let brief = PathSwitchConfig::OWNER_DEFAULT.sustain - Duration::from_millis(1);
    assert_eq!(
        chosen(measured(40, 0.0, brief)),
        Some(RankedPath::ServerRelay)
    );
}

#[test]
fn a_tunnel_measured_best_for_long_enough_is_chosen() {
    let sustained = PathSwitchConfig::OWNER_DEFAULT.sustain;
    assert_eq!(
        chosen(measured(40, 0.0, sustained)),
        Some(RankedPath::Volunteer)
    );
}
