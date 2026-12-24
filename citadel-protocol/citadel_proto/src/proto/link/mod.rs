//! The protocol's side of the RobustConnectionManager (`ROBUST-CONNECTION-MANAGER.md` §2.1): the
//! node-wide mode that selects it, the clock it reads, the C2S pieces of lane L1 (cancelling an
//! in-flight connect, §9.1; the stream swap that keeps a session across a new path, §5.2), and
//! lane L2's P2P manager. Each kind of link reaches the kernel in
//! one order, path → seal → deliver, through the `citadel_link::LinkEstablisher` contract, and a
//! [`manager`] keeps it existing while the user keeps it open. The decisions live in
//! `citadel_link`; this module is its I/O.

mod abort;
mod c2s_establisher;
mod clock;
pub(crate) mod cutover;
mod deadline;
pub(crate) mod drain;
pub(crate) mod journal;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod manager;
pub(crate) mod merge;
mod mode;
pub(crate) mod p2p;
pub(crate) mod path_dialer;
mod production;
pub(crate) mod reattach;
pub(crate) mod rewind;
mod server_id;
#[cfg(test)]
mod server_id_tests;
mod session_link;
pub(crate) mod swap;
mod swap_cut;
mod swap_run;
#[cfg(test)]
pub(crate) mod test_policy;
mod writer_task;

pub use abort::AbortGuard;
pub(crate) use abort::{until_aborted, InFlightConnects};
pub(crate) use c2s_establisher::{C2sEstablisher, C2sPath};
pub use clock::RuntimeClock;
pub(crate) use deadline::{is_login_deadline, login_deadline, login_deadline_error, LoginDeadline};
pub use mode::{LinkManagerMode, ManagedLinks, ManagedLinksError};
pub use production::{PRODUCTION_FAMILY_POLICY, PRODUCTION_LINK_POLICY};
pub use server_id::{ResponderId, ServerId};

/// The port a managed node's deadlines read, and the time it speaks in.
pub use citadel_link::{Clock, Millis};
/// The future a [`Clock`] sleeps with.
pub use citadel_negotiation::ports::BoxFuture;
