//! A tunnel's route as path selection sees it (VOLUNTEER-RELAY.md §2.6). Its measurement is the
//! route's own (its sealed probe and its QUIC counters), passed through untouched: the round-trip
//! bucket a volunteer reports for its leg to the target is never one, so [`TunnelRoute`] has no
//! place for it, and a route not yet measured stays unmeasured, which the owner's rule never
//! selects automatically. A class rides the tunnel only when the volunteer granted it and the
//! pair's stamped plan allows PeerRelay for it. A volunteer winding down drains the route, and
//! leaving a draining volunteer does not wait out the dwell.

use crate::proto::{
    DrainReason, PathClass, PathClasses, PathHealth, PathMeasurement, PathView, RankedPath,
    TrafficClass,
};

/// A ready tunnel's route to the target.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TunnelRoute {
    /// What the volunteer granted.
    pub granted: PathClasses,
    /// The route's own measurement; [`PathMeasurement::NONE`] until it has one.
    pub measurement: PathMeasurement,
    /// The volunteer is winding the tunnel down.
    pub closing: bool,
}

/// The tunnel as a candidate for `traffic`, when it may carry it; `plan` is what the pair's
/// stamped plan allows on PeerRelay.
pub fn volunteer_view(
    route: &TunnelRoute,
    plan: PathClasses,
    traffic: TrafficClass,
) -> Option<PathView> {
    let allowed = route.granted.intersection(plan);
    let carried = match traffic {
        TrafficClass::Reliable => PathClass::Msg,
        TrafficClass::Unreliable => PathClass::Media,
    };
    if !allowed.contains(carried) {
        return None;
    }
    let health = match route.closing {
        true => PathHealth::Draining(DrainReason::VolunteerWithdrawing),
        false => PathHealth::Working,
    };
    Some(PathView {
        path: RankedPath::Volunteer,
        health,
        measurement: route.measurement,
    })
}

/// Whether leaving a path in `health` skips the rest between moves: a volunteer winding down
/// takes its tunnel with it, so waiting would drop traffic.
pub fn bypasses_dwell(health: PathHealth) -> bool {
    health == PathHealth::Draining(DrainReason::VolunteerWithdrawing)
}
