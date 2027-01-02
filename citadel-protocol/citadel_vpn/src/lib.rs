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
pub mod confirm;
pub mod connection_record;
#[cfg(test)]
mod connection_record_tests;
pub mod connections;
#[cfg(test)]
mod connections_tests;
pub mod count;
pub mod egress_steps;
pub mod exit;
pub mod exit_records;
#[cfg(test)]
mod exit_records_choice_tests;
#[cfg(test)]
mod exit_records_tests;
#[cfg(test)]
mod exit_tests;
pub mod flow;
#[cfg(test)]
mod flow_tests;
pub mod forwarding;
pub mod fragment;
#[cfg(test)]
mod fragment_tests;
pub mod frame;
#[cfg(test)]
mod frame_tests;
pub mod if_addr;
pub mod ip;
pub mod list;
pub mod local_net;
#[cfg(test)]
mod local_net_tests;
pub mod net;
pub mod offer;
pub mod opening;
#[cfg(test)]
mod opening_tests;
pub mod other_vpn;
pub mod overlap;
#[cfg(test)]
mod overlap_tests;
pub mod own_networks;
pub mod plan;
pub mod plan_build;
#[cfg(test)]
mod plan_build_tests;
mod plan_check;
#[cfg(test)]
mod plan_tests;
pub mod ports;
pub mod record_space;
pub mod ruleset;
pub mod ruleset_closed;
pub mod ruleset_v6;
pub mod standing;
pub mod wish;

pub use accept::{accept_list, usable_entry, EntryRefusal, ListRefusal};
pub use choose::{choose, Choice};
pub use confirm::{
    AccountSays, ServerSays, Word, ASK_AGAIN_EVERY, MAX_CONFIRMED, MAX_ROOMS, WORD_GOOD_FOR,
};
pub use connection_record::{first_line, kept_on, ConnectionRecord};
pub use connections::{Connections, PerMember};
pub use count::{Counted, Meter};
pub use egress_steps::{
    egress_steps, families, uplink_routes, Begun, EgressStep, UplinkRoute, EXIT_ROUTES,
};
pub use exit::{AdmitRefusal, CanRecord, ExitTable};
pub use exit_records::{ExitRecords, MemberDay};
pub use flow::{flow, Flow, Way};
pub use forwarding::{
    forwarding_plan, Family, ForwardingPlan, Switch, Switched, Sysctl, V6NotForwarded, V6Probe,
};
pub use fragment::{outbound, OutboundError, Reassembler};
pub use frame::{
    Ask, CloseReason, Frame, FrameError, Grant, RecordsChoice, RefuseReason, Want, KIND_ASK,
    KIND_CLOSE, KIND_GRANT, KIND_REFUSE,
};
pub use if_addr::IfAddr;
pub use list::{AdvertisedEntry, AdvertisedList, SignedAdvertisedList};
pub use local_net::{is_local, local_ranges, tunnel_covers, widest};
pub use net::{IpNet, IpNetError};
pub use offer::{Audience, Records, RecordsOffer, ServerOffer, Serves, VpnHelloBody, VPN_MTU};
pub use opening::{Kept, Opening, OpeningEvent, OpeningState, KEEP_ALIVE};
pub use other_vpn::{macos_kind, other_vpns, Link, LinkKind};
pub use overlap::{against_chosen, overlaps, Overlap};
pub use own_networks::OwnNetworks;
pub use plan::{
    ExitRules, FirewallRule, MasqueradePorts, OnAgentGone, Plan, PlanRole, Step, Undo, Via,
    PLAN_VERSION,
};
pub use plan_build::{plan, ClientChoices, PlanBuildError, SendThrough};
pub use plan_check::PlanError;
pub use ports::{Packet, PacketSink, PacketSource, Serve};
pub use record_space::{RecordSpace, Shares};
pub use ruleset::{ruleset, ruleset_closing, RulesetError};
pub use ruleset_closed::closed_table;
pub use ruleset_v6::{v6_forward_only_tunnel, V6_GUARD_TABLE};
pub use standing::Standing;
pub use wish::Wish;
