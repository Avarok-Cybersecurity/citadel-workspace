//! An edge's weight: what was measured of it, what it costs, and the rank derived from both.

use serde::{Deserialize, Serialize};

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// The weight of an edge (DESIGN.md §2.5). A figure not measured is absent, never zero.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LinkWeight {
    /// Smoothed round trip (RFC 6298 SRTT), milliseconds.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub rtt_ms: Option<f32>,
    /// Round-trip variation (RFC 6298 RTTVAR), milliseconds.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub jitter_ms: Option<f32>,
    /// Packets lost over the recent window, percent.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub loss_pct: Option<f32>,
    /// Delivery-rate estimate, kilobits per second.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub throughput_kbps: Option<u32>,
    pub cost: Cost,
    /// How many samples the figures rest on.
    pub samples: u32,
    /// Milliseconds since the last sample.
    pub age_ms: u32,
    pub source: WeightSource,
    /// Lower is better; absent when the edge is unusable or nothing is known. Additive along a
    /// path, so a path's rank is the sum of its hops'.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub rank: Option<u32>,
}

/// What an edge costs and who pays.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct Cost {
    pub class: CostClass,
    /// The server policy's weight for this kind of path (`PathRule.cost_weight`).
    pub policy_cost_weight: u32,
}

/// Who pays for an edge's traffic.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum CostClass {
    Free,
    /// Our own relays.
    Operated,
    /// A third party's metered relay.
    ThirdPartyMetered,
    /// The workspace server's relay.
    ServerMetered,
}

/// Where an edge's figures came from.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum WeightSource {
    /// This device measured the edge itself.
    Measured,
    /// Computed from other edges (an end-to-end figure less a measured hop).
    Derived,
    ReportedByPeer,
    Predicted,
}
