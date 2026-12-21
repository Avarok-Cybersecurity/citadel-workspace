//! Volunteer relaying on a node's live links (VOLUNTEER-RELAY.md §2.3): the control messages'
//! wire form, the sends they ask to be delayed, and the driver that runs one node's
//! [`VolunteerNode`](citadel_types::proto::volunteer::VolunteerNode) against its peers. Inert
//! below `PEER_RELAY_SINCE`: the node never sends to, or acts on, a peer below the gate.

/// The log target of volunteer relaying's decisions; off unless asked for (debug level).
pub(crate) const LOG_TARGET: &str = "citadel::volunteer";

pub(crate) mod beside_campaign;
pub(crate) mod delayed;
#[cfg(test)]
mod delayed_tests;
pub(crate) mod driver;
#[cfg(test)]
mod driver_tests;
pub(crate) mod facts;
#[cfg(test)]
mod facts_tests;
#[cfg(all(feature = "localhost-testing", target_family = "wasm"))]
pub(crate) mod forwarder_probe;
pub(crate) mod hub_tunnels;
pub(crate) mod hubs;
#[cfg(test)]
mod hubs_tests;
pub(crate) mod link;
pub(crate) mod pair;
pub(crate) mod pair_control;
#[cfg(all(test, not(target_family = "wasm")))]
mod pair_fixtures;
#[cfg(all(test, not(target_family = "wasm")))]
mod pair_tests;
#[cfg(all(test, not(target_family = "wasm")))]
mod relay_health_tests;
pub(crate) mod wire;
#[cfg(test)]
mod wire_tests;
