//! The VPN's privileged helper (docs/plans/vpn/06-client-os.md, 11-security.md §11.3): the only
//! code of the VPN that runs with privilege. It applies a checked `Plan` for the agent, journals
//! every change before making it, and puts the machine back when the agent stops, goes away, or
//! this process is killed.
//!
//! [`core`] and [`engine`] are pure (the engine is written against [`ports`]); `os` and `server`
//! are the thin Unix ends.

pub mod core;
pub mod engine;
mod engine_hold;
mod engine_undo;
pub mod ports;

#[cfg(unix)]
pub mod os;
#[cfg(unix)]
pub mod server;

#[cfg(test)]
mod engine_tests;
#[cfg(test)]
mod fake;
#[cfg(test)]
mod fake_journal;
#[cfg(test)]
mod kill_tests;
#[cfg(test)]
pub(crate) mod test_plan;
