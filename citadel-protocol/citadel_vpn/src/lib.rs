//! The VPN's pure half (docs/plans/vpn/02-pipelines.md §2.3): frames, offers, the advertised list,
//! the helper's `Plan`, and the transforms the three pipelines are built from. No I/O, no clock,
//! no runtime: time is passed in, and the list's signature check is injected by its caller.
//! Compiled only with the `vpn` feature of the crates above it.
#![forbid(unsafe_code)]

pub mod codec;
pub mod frame;
#[cfg(test)]
mod frame_tests;
pub mod list;
pub mod net;
pub mod offer;
pub mod plan;
mod plan_check;
#[cfg(test)]
mod plan_tests;
pub mod ports;

pub use frame::{CloseReason, Frame, FrameError, Grant, RefuseReason, Want};
pub use list::{AdvertisedEntry, AdvertisedList, SignedAdvertisedList};
pub use net::{IpNet, IpNetError};
pub use offer::{Audience, Records, ServerOffer, Serves, VpnHelloBody, VPN_MTU};
pub use plan::{
    ExitRules, FirewallRule, OnAgentGone, Plan, PlanRole, Step, Undo, Via, PLAN_VERSION,
};
pub use plan_check::PlanError;
pub use ports::{Packet, PacketSink, PacketSource, Serve};

/// Compiled only into VPN code. The release scan of a build without the `vpn` feature must not
/// find it; a build with the feature must (09 §9.4).
pub const VPN_BUILD_MARKER: &str = "citadel-vpn-surface:compiled-in";
