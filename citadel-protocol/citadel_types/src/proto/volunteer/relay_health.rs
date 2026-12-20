//! Relay health on top of the route's own probes (VOLUNTEER-RELAY.md S5). A volunteer can drop
//! but not tamper: a flipped bit fails AEAD and is a drop. Loss on the tunnel's end-to-end route
//! while the leg to the volunteer stays clean puts the fault at the volunteer or on its leg to
//! the target. The pair then avoids that volunteer for that target for a while, locally: nothing
//! is reported and no reputation is kept. Unmeasured loss never convicts.

use std::collections::HashMap;
use std::time::Duration;

use crate::proto::PathMeasurement;

/// How long a pair avoids a volunteer it found faulty for a target.
pub const AVOID_FOR: Duration = Duration::from_secs(30 * 60);
/// End-to-end loss at or above this, in percent, is a fault…
pub const FAULT_LOSS_PCT: f64 = 5.0;
/// …when the leg to the volunteer loses no more than this.
pub const CLEAN_LEG_LOSS_PCT: f64 = 1.0;

/// Whether the tunnel's `route` shows a fault at the volunteer: its loss, measured for at least
/// `sustain`, is high while the `leg` to the volunteer, also measured, is clean.
pub fn relay_fault(route: &PathMeasurement, leg: &PathMeasurement, sustain: Duration) -> bool {
    let (Some(end_to_end), Some(leg_loss)) = (route.loss_pct, leg.loss_pct) else {
        return false;
    };
    route.measured_for >= sustain && end_to_end >= FAULT_LOSS_PCT && leg_loss <= CLEAN_LEG_LOSS_PCT
}

/// The volunteers a pair avoids, per target, until their time is up.
#[derive(Debug, Default)]
pub struct AvoidedVolunteers {
    until: HashMap<(u64, u64), Duration>,
}

impl AvoidedVolunteers {
    /// Avoids `forwarder` for `target` for [`AVOID_FOR`] from `now`.
    pub fn avoid(&mut self, forwarder: u64, target: u64, now: Duration) {
        self.until.retain(|_, until| *until > now);
        let _ = self.until.insert((forwarder, target), now + AVOID_FOR);
    }

    pub fn avoids(&self, forwarder: u64, target: u64, now: Duration) -> bool {
        self.until
            .get(&(forwarder, target))
            .is_some_and(|until| *until > now)
    }

    pub fn len(&self) -> usize {
        self.until.len()
    }

    pub fn is_empty(&self) -> bool {
        self.until.is_empty()
    }
}
