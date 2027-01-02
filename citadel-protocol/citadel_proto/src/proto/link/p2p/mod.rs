//! The P2P establisher: today's attempt split into its three steps (§1.2, §8).
//!
//! - **path** ([`direct`]): the hole punch and the QUIC handshake over it, from the
//!   attempt body of `attempt_simultaneous_hole_punch`;
//! - **seal** ([`wrap`]): the QUIC connection wrapped into the session's framing, bound to
//!   the P2P connection the key exchange made;
//! - **deliver** ([`attach`]): the wrapped route attached to that connection, with the tasks
//!   that carry it and report its end.
//!
//! `handle_p2p_stream` is now `attach(wrap(..))`, so the campaign (`LinkManagerMode::Legacy`)
//! and the manager run one implementation of each step.

/// How often a route's measurements are read: its QUIC counters (`sampler`), and the facts a
/// volunteer pair re-reads from its path cell (`volunteer::pair`).
pub(crate) const SAMPLE_EVERY: citadel_io::time::Duration =
    citadel_io::time::Duration::from_secs(2);

pub(crate) mod agree;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod attach;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod carry;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod context;
/// Which of two ends that both present a link's resume answers, and which withdraws.
#[cfg(not(target_family = "wasm"))]
pub(crate) mod crossed_resume;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod direct;
#[cfg(not(target_family = "wasm"))]
mod disconnect_task;
#[cfg(not(target_family = "wasm"))]
mod drain;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod establisher;
#[cfg(not(target_family = "wasm"))]
mod failure;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod family_move;
pub(crate) mod feed_carry;
#[cfg(not(target_family = "wasm"))]
mod follow;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod handles;
pub(crate) mod launch;
#[cfg(not(target_family = "wasm"))]
mod leaving;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod managed;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod moves;
#[cfg(not(target_family = "wasm"))]
mod order;
#[cfg(not(target_family = "wasm"))]
mod outcome;
pub(crate) mod park;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod parked_links;
pub(crate) mod path_work;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod relay_remake;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod relay_room;
#[cfg(not(target_family = "wasm"))]
mod release;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod resume;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod resume_relayed;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod resume_steps;
#[cfg(not(target_family = "wasm"))]
mod resumed_path;
#[cfg(not(target_family = "wasm"))]
mod route_connection;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod sampler;
#[cfg(all(test, not(target_family = "wasm")))]
mod sampler_tests;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod standby;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod start;
pub(crate) mod stream_end;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod superseded;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod turn;
#[cfg(not(target_family = "wasm"))]
mod unresumed;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod volunteer_explore;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod volunteer_route;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod volunteer_route_keep;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod volunteer_route_take;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod volunteer_vpn;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod volunteer_wants;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod wrap;
