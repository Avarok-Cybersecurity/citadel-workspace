//! The Citadel agent in a dedicated Web Worker: the in-page agent mobile runs where the
//! installed agent cannot (docs/IN-PAGE-AGENT.md). The worker speaks the agent's ordinary
//! InternalServiceRequest/Response protocol to the page through `envelope` messages.

pub mod config;
pub mod envelope;
pub mod rtc_core;
pub mod rtc_room;
pub mod rtc_wire;

#[cfg(target_arch = "wasm32")]
mod console;
#[cfg(target_arch = "wasm32")]
mod port_io;
#[cfg(target_arch = "wasm32")]
mod rtc_bridge;
#[cfg(target_arch = "wasm32")]
mod rtc_bridge_peer;
#[cfg(target_arch = "wasm32")]
mod store_lock;
#[cfg(target_arch = "wasm32")]
mod worker;
#[cfg(target_arch = "wasm32")]
mod worker_role;
