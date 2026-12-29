//! The VPN's privileged helper (docs/plans/vpn/06-client-os.md, 11-security.md §11.3): the only
//! code of the VPN that runs with privilege. It applies a checked `Plan` for the agent, journals
//! every change before making it, and puts the machine back when the agent stops, goes away, or
//! this process is killed.
//!
//! [`core`], [`engine`] and [`service`] are pure (written against [`ports`]); `os` and `server`
//! are the thin Unix ends.

pub mod core;
pub mod engine;
mod engine_apply;
mod engine_end;
mod engine_follow;
mod engine_hold;
mod engine_undo;
mod engine_unread;
pub mod ports;
pub mod service;
pub mod service_time;

#[cfg(unix)]
pub mod lender;
#[cfg(unix)]
mod lender_keep;
#[cfg(all(unix, test))]
mod lender_tests;
#[cfg(unix)]
pub mod os;
#[cfg(unix)]
pub mod server;
#[cfg(unix)]
pub mod share_ports;

#[cfg(test)]
mod engine_follow_tests;
#[cfg(test)]
mod engine_hold_tests;
#[cfg(test)]
mod engine_said_tests;
#[cfg(test)]
mod engine_split_tests;
#[cfg(test)]
mod engine_stuck_tests;
#[cfg(test)]
mod engine_tests;
#[cfg(test)]
mod engine_unread_tests;
#[cfg(test)]
mod fake;
#[cfg(test)]
mod fake_journal;
#[cfg(all(unix, test))]
mod fake_share;
#[cfg(test)]
mod fake_world;
#[cfg(test)]
mod kill_tests;
#[cfg(test)]
mod service_block_tests;
#[cfg(test)]
mod service_hold_tests;
#[cfg(test)]
mod service_lasting_tests;
mod service_look;
#[cfg(test)]
mod service_look_tests;
#[cfg(test)]
mod service_note_tests;
#[cfg(test)]
mod service_person_tests;
#[cfg(test)]
mod service_silence_tests;
#[cfg(test)]
mod service_tests;
#[cfg(test)]
pub(crate) mod test_plan;
