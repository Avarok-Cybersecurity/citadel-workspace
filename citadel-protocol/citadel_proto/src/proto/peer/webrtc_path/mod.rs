//! A direct path over WebRTC: between two browsers, or a browser and a native node.
//!
//! The two ends agree what to open a path on ([`transports`]), exchange descriptions through the
//! server ([`signalling`]), and open the data channels an [`end`] gives them. Those are a candidate
//! until a probe sealed under the peers' own session has crossed it both ways, naming the
//! certificates each end sees ([`proof`]); then it carries the connection ([`prover`]).
//! [`attempt`] runs all of it. What differs between a browser and a native node is only its
//! [`end::WebRtcEnd`].

pub(crate) mod attempt;
mod candidate;
pub(crate) mod datagrams;
pub(crate) mod end;
pub mod gather;
mod kept;
pub(crate) mod proof;
mod prover;
pub(crate) use prover::CarriedAs;
#[cfg(any(test, target_family = "wasm"))]
pub(crate) mod reported_relay;
pub(crate) mod restart;
pub(crate) mod restart_ask;
pub(crate) mod restart_link;
mod route_watch;
#[cfg(test)]
mod scripted_end;
mod signalling;
pub mod transports;
pub(crate) mod volunteer_leg;
