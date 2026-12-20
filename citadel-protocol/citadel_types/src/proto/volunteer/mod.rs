//! Volunteer peer relaying (docs/plans/network-topology/VOLUNTEER-RELAY.md): a member that holds
//! direct paths to two peers may forward their end-to-end connection's opaque datagrams, when it
//! has opted in. These are the pure cores (phase VR1): the volunteer's settings, its admission
//! decision, the token buckets that cap what it forwards, and its tunnel table. None of them does
//! I/O or reads a clock; the caller passes `now` as the time since an epoch of its choosing.

mod admission;
#[cfg(test)]
mod admission_tests;
mod bucket;
#[cfg(test)]
mod bucket_tests;
mod config;
#[cfg(test)]
mod config_tests;
pub mod frame;
#[cfg(test)]
mod frame_tests;
mod plane;
#[cfg(test)]
mod plane_tests;
mod requests;
#[cfg(test)]
mod requests_tests;
mod tunnel_table;
#[cfg(test)]
mod tunnel_table_tests;
mod tunnel_types;

pub use admission::{admit, Admission, LegState, TunnelAsk, VolunteerRefusal, WireAnswer};
pub use bucket::TokenBucket;
pub use config::{PeerRelayUse, RelayScope, VolunteerConfigError, VolunteerRelayConfig};
pub use plane::{ForwardingPlane, Leg, PlaneOutcome};
pub use requests::RequestLimiter;
pub use tunnel_table::TunnelTable;
pub use tunnel_types::{
    ClosedTunnel, Forward, TunnelCloseReason, TunnelEnd, TunnelId, TunnelOpenError,
};
