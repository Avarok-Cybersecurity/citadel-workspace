//! One source of credentials for the installed agent and the in-page agent
//! (docs/AGENT-HANDOVER.md): typed account records, a writer lease, newest-wins generations.
//!
//! - lease.rs, manifest.rs: the rules, pure.
//! - ports.rs, manifest_store.rs: where records and the manifest are stored, behind seams.
//! - side.rs: one agent's export, import and claim over those.
//! - kernel_side.rs: the ports of a running agent; standby.rs: of the in-page agent's store-only
//!   standby; respond.rs: the three requests, answered the same way by both.
//! - page_values.rs: what a window keeps in the agent's own record (CID 0), as one record.
//! - The files follow the records, by kernel/kept_files.

mod history_port;
mod hosting;
mod inbox_kept;
mod kernel_side;
mod lease;
mod manifest;
mod manifest_store;
mod page_values;
mod ports;
mod respond;
mod side;
mod side_restart;
mod side_superseded;
mod single_port;
mod standby;
mod takeover;
mod unreadable;
mod unsent;
mod unsent_superseded;

use citadel_internal_service_types::{HandoverRefusal, LeaseHolder};

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) use manifest_store::ManifestStore;
pub(crate) use ports::accounts_of_this_device;
pub(crate) use respond::respond;
pub use standby::{ClaimRefused, Standby};

/// Which of the device's two agents this build is.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) const THIS_AGENT: LeaseHolder = LeaseHolder::InstalledAgent;
#[cfg(target_arch = "wasm32")]
pub(crate) const THIS_AGENT: LeaseHolder = LeaseHolder::InPageAgent;

/// Why a handover step was refused: the kind the page acts on, and words for a person. Never
/// the material.
pub(crate) type Refusal = (HandoverRefusal, String);
