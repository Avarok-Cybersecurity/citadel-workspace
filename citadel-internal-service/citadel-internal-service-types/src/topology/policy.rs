//! The path policy a session's selection follows, as the node itself holds it: per traffic
//! class, the order of path kinds best first and the floor a working path must stay within. The
//! UI orders each class's rows and marks floor breaches from this, never from a copy of its own.

use serde::{Deserialize, Serialize};

#[cfg(feature = "typescript")]
use ts_rs::TS;

use super::{PathCategory, TrafficClassReport};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PathPolicyReport {
    /// One entry per traffic class.
    pub classes: Vec<ClassPolicyReport>,
    /// Whether a working path within its floor is left for a better one.
    pub opportunistic_upgrade: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ClassPolicyReport {
    pub traffic_class: TrafficClassReport,
    /// Every path kind, best first.
    pub order: Vec<PathCategory>,
    pub floor: FloorReport,
}

/// The worst a working path may show for its class before it must be left.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct FloorReport {
    pub max_rtt_ms: u32,
    pub max_loss_pct: f32,
    pub max_jitter_ms: u32,
}

/// Which of a route's measured figures are past one class's floor; an unmeasured one never is.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct FloorBreachReport {
    pub rtt: bool,
    pub loss: bool,
    pub jitter: bool,
}

/// A route's breaches of one traffic class's floor.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ClassBreaches {
    pub traffic_class: TrafficClassReport,
    pub breaches: FloorBreachReport,
}
