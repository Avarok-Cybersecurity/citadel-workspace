//! Reattach v3 for peer-to-peer links (`docs/plans/zero-rtt-resumption/P2P.md`). A vconn is the
//! resumable unit and its routes are its paths. Each end issues a chain to the other and runs the
//! responder's admission rule (`super::admission`) over the link's P2P ratchet, so either end can
//! resume, over any transport, directly or relayed through the server, which only routes it.

pub(crate) mod end;
pub(crate) mod gate;
pub(crate) mod keys;
pub(crate) mod link;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod offer;
pub(crate) mod park;
pub(crate) mod seed;
pub(crate) mod swap;

// Two threads on one state container: only a multi-threaded build has the lock to deadlock on.
#[cfg(all(test, feature = "multi-threaded", not(target_family = "wasm")))]
mod answer_lock_tests;
#[cfg(test)]
mod end_tests;
#[cfg(test)]
mod fixture;
#[cfg(test)]
mod lost_confirm_tests;
#[cfg(test)]
mod proof_tests;
#[cfg(test)]
mod relay_tests;
#[cfg(test)]
mod swap_tests;
