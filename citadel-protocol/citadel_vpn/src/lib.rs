//! The VPN's pure half (docs/plans/vpn/02-pipelines.md §2.3): frames, offers, the advertised list,
//! the helper's `Plan`, and the transforms the three pipelines are built from. No I/O, no clock,
//! no runtime: time is passed in, and the list's signature check is injected by its caller.
//! Compiled only with the `vpn` feature of the crates above it.
#![forbid(unsafe_code)]

pub mod accept;
#[cfg(test)]
mod accept_tests;
pub mod choose;
pub mod codec;
pub mod count;
pub mod exit;
#[cfg(test)]
mod exit_tests;
pub mod fragment;
#[cfg(test)]
mod fragment_tests;
pub mod frame;
#[cfg(test)]
mod frame_tests;
pub mod ip;
pub mod list;
pub mod net;
pub mod offer;
pub mod opening;
pub mod plan;
pub mod plan_build;
#[cfg(test)]
mod plan_build_tests;
mod plan_check;
#[cfg(test)]
mod plan_tests;
pub mod ports;
pub mod ruleset;

pub use accept::{accept_list, usable_entry, EntryRefusal, ListRefusal};
pub use choose::{choose, Choice};
pub use count::{Counted, Meter};
pub use exit::{AdmitRefusal, ExitTable};
pub use fragment::{outbound, OutboundError, Reassembler};
pub use frame::{CloseReason, Frame, FrameError, Grant, RefuseReason, Want};
pub use list::{AdvertisedEntry, AdvertisedList, SignedAdvertisedList};
pub use net::{IpNet, IpNetError};
pub use offer::{Audience, Records, ServerOffer, Serves, VpnHelloBody, VPN_MTU};
pub use opening::{Opening, OpeningEvent, OpeningState};
pub use plan::{
    ExitRules, FirewallRule, OnAgentGone, Plan, PlanRole, Step, Undo, Via, PLAN_VERSION,
};
pub use plan_build::{plan, ClientChoices, PlanBuildError, SendThrough};
pub use plan_check::PlanError;
pub use ports::{Packet, PacketSink, PacketSource, Serve};
pub use ruleset::{ruleset, RulesetError};

/// Compiled only into VPN code. The release scan of a build without the `vpn` feature must not
/// find it; a build with the feature must (09 §9.4).
pub const VPN_BUILD_MARKER: &str = "citadel-vpn-surface:compiled-in";
