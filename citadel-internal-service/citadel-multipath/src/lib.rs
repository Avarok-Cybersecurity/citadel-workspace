//! One messaging layer over every path to a recipient device: direct, through
//! the server, or into the server's mailbox.
//!
//! Business logic only. Transports, storage, time and randomness all arrive
//! through traits, so every decision here runs deterministically against the
//! in-memory implementations (`memory` feature) and the crate builds for
//! `wasm32-unknown-unknown`.
//!
//! The traits use `async fn` without `Send` bounds on purpose: the browser is
//! single-threaded, and native implementations add the bounds they need.
#![cfg_attr(not(feature = "std"), no_std)]
#![allow(async_fn_in_trait)]
#![forbid(unsafe_code)]

extern crate alloc;

pub mod ids;
pub mod inbox;
pub mod link;
pub mod messenger;
pub mod outbox;
pub mod path;
pub mod plan;
pub mod server;
pub mod state;
pub mod wire;

#[cfg(feature = "conformance")]
pub mod conformance;
#[cfg(feature = "memory")]
pub mod memory;

pub use ids::{Cid, Cursor, DeviceId, Instant, MessageId, PathId, Pointer, Seq, Ttl};
pub use link::{Frame, FrameLink, LinkError, LinkHealth};
pub use plan::{plan, Plan, Presence};
