//! Which volunteers a requester asks to carry it to a target (VOLUNTEER-RELAY.md §2.2). Only a
//! volunteer that advertised to this node, holds a measured direct route to it, and is at the
//! gate qualifies, and never one the pair avoids for that target (`relay_health`). A target
//! already reached directly, below the gate, or not live gets none. The order is the measured
//! round trip to the volunteer, then its headroom; an unmeasured route is not ranked by guess,
//! it is left out. How many run at once and how often is the requester's limiter.

use std::time::Duration;

use super::{AvoidedVolunteers, Headroom, LegState, PeerDirectory};

/// The volunteers worth asking for a tunnel to `target`, best first; `volunteers` are those
/// whose adverts this node holds.
pub fn forwarders_to_try(
    target: u64,
    volunteers: &[(u64, Headroom)],
    dir: &impl PeerDirectory,
    avoided: &AvoidedVolunteers,
    now: Duration,
) -> Vec<u64> {
    let target_wants_one =
        dir.at_gate(target) && dir.live(target) && dir.leg(target) != LegState::Direct;
    if !target_wants_one {
        return Vec::new();
    }
    let mut ranked: Vec<(Duration, Headroom, u64)> = volunteers
        .iter()
        // Never the target itself: it would need a direct leg, and then it wants no tunnel.
        .filter(|(b, _)| dir.at_gate(*b) && dir.leg(*b) == LegState::Direct)
        .filter(|(b, _)| !avoided.avoids(*b, target, now))
        .filter_map(|(b, room)| Some((dir.rtt(*b)?, *room, *b)))
        .collect();
    ranked.sort_by(|x, y| x.0.cmp(&y.0).then(y.1.cmp(&x.1)).then(x.2.cmp(&y.2)));
    ranked.into_iter().map(|(_, _, b)| b).collect()
}
