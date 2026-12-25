//! Volunteer peer relaying (docs/plans/network-topology/VOLUNTEER-RELAY.md): a member that holds
//! direct paths to two peers may forward their end-to-end connection's opaque datagrams, when it
//! has opted in. These are the pure cores: the volunteer's settings, its admission decision, the token
//! buckets that cap what it forwards, its tunnel table (VR1), the forwarding plane (VR2), and
//! the control plane's messages and three roles (VR3), and what path selection reads of them:
//! which volunteers to ask, a tunnel as a candidate, and relay health (VR4). None of them does
//! I/O or reads a clock; the caller passes `now` as the time since an epoch of its choosing.

mod admission;
#[cfg(test)]
mod admission_tests;
mod advert;
#[cfg(test)]
mod advert_tests;
mod attempts;
#[cfg(test)]
mod attempts_tests;
mod bound;
mod bucket;
#[cfg(test)]
mod bucket_tests;
mod candidate;
#[cfg(test)]
mod candidate_selection_tests;
#[cfg(test)]
mod candidate_tests;
mod config;
#[cfg(test)]
mod config_tests;
mod control;
mod explorer;
#[cfg(test)]
mod explorer_tests;
pub mod frame;
#[cfg(test)]
mod frame_tests;
mod intents;
#[cfg(test)]
mod intents_tests;
mod limits;
#[cfg(test)]
mod limits_tests;
mod node;
#[cfg(test)]
mod node_fixtures;
#[cfg(test)]
mod node_gate_tests;
#[cfg(test)]
mod node_leg_tests;
#[cfg(test)]
mod node_stop_tests;
#[cfg(test)]
mod node_tests;
mod node_types;
mod outbound;
mod peer_shares;
mod plane;
#[cfg(test)]
mod plane_tests;
#[cfg(test)]
mod plane_vpn_tests;
mod relay_health;
#[cfg(test)]
mod relay_health_tests;
mod requester_role;
#[cfg(test)]
mod requester_role_tests;
mod requests;
#[cfg(test)]
mod requests_tests;
#[cfg(test)]
mod roles_tests;
mod target_role;
#[cfg(test)]
mod target_role_tests;
#[cfg(test)]
mod tunnel_reserve_tests;
mod tunnel_table;
#[cfg(test)]
mod tunnel_table_peer_tests;
#[cfg(test)]
mod tunnel_table_tests;
mod tunnel_types;
mod volunteer_role;
#[cfg(test)]
mod volunteer_role_close_tests;
#[cfg(test)]
mod volunteer_role_fixtures;
#[cfg(test)]
mod volunteer_role_tests;
#[cfg(feature = "vpn")]
mod vpn_role;
#[cfg(all(test, feature = "vpn"))]
mod vpn_role_tests;
#[cfg(all(test, not(feature = "vpn")))]
mod vpn_word_off_tests;

pub use admission::{
    admit, Admission, LegState, OpenTunnels, TunnelAsk, VolunteerRefusal, WireAnswer,
};
pub use advert::{headroom, AdvertBook, AdvertPacer, ADVERT_INTERVAL};
pub use attempts::{
    AttemptLimiter, ATTEMPT_WINDOW, MAX_ATTEMPTS_PER_TARGET, MAX_PARALLEL_ATTEMPTS,
};
pub use bound::{Bound, VpnRelayLimits, VpnRelayLimitsError};
pub use bucket::TokenBucket;
pub use candidate::{bypasses_dwell, volunteer_view, TunnelRoute};
pub use config::{PeerRelayUse, RelayScope, VolunteerConfigError, VolunteerRelayConfig};
pub use control::{
    AdvertScope, Headroom, RelayNonce, RttBucket, VolunteerAdvert, VolunteerControl,
};
pub use explorer::forwarders_to_try;
pub use intents::{IntentStore, INTENT_LIFETIME, MAX_INTENTS_PER_REQUESTER};
pub use limits::{NetworkLimits, ResourceLimit, VolunteerLimits, VolunteerLimitsError};
pub use node::VolunteerNode;
pub use node_types::{NodeSettings, NodeStep, PeerDirectory, TunnelWish};
pub use outbound::{Outbound, Step, VolunteerEvent};
pub use plane::{ForwardingPlane, Leg, PlaneOutcome};
pub use relay_health::{
    relay_fault, AvoidedVolunteers, AVOID_FOR, CLEAN_LEG_LOSS_PCT, FAULT_LOSS_PCT,
};
pub use requester_role::{AttemptAsk, AttemptRefusal, ReadyTunnel, RequesterRole, ATTEMPT_TIMEOUT};
pub use requests::RequestLimiter;
pub use target_role::{AcceptedTunnel, IncomingOffer, OfferContext, OfferRefusal, TargetRole};
pub use tunnel_table::TunnelTable;
pub use tunnel_types::{
    ClosedTunnel, Forward, TunnelCloseReason, TunnelEnd, TunnelId, TunnelOpenError,
};
pub use volunteer_role::{IncomingRequest, RequestView, VolunteerRole, OFFER_TIMEOUT};
#[cfg(feature = "vpn")]
pub use vpn_role::{VpnRoleBook, VpnRoleTeller};
