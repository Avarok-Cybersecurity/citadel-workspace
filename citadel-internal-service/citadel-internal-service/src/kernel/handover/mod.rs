//! One source of credentials for the installed agent and the in-page agent
//! (docs/AGENT-HANDOVER.md): typed account records, a writer lease, newest-wins generations.
//!
//! - lease.rs, manifest.rs: the rules, pure.
//! - ports.rs, manifest_store.rs: where records and the manifest are stored, behind seams.
//! - side.rs, side_import.rs, side_take.rs, side_removed.rs: one agent's export, import and claim over those.
//! - lend_rules.rs: what the installed agent does not send, pure.
//! - take_rules.rs, same_account.rs, books.rs: what it takes of a browser's records, pure.
//! - kernel_side.rs: the ports of a running agent; standby.rs: of the in-page agent's store-only
//!   standby; respond.rs: the three requests, answered the same way by both.
//! - reach.rs: whose records a request reaches, and what is lent of the rest, pure.
//! - page_values.rs: what a window keeps in the agent's own record (CID 0), as one record.
//! - accounts_port.rs, accounts_taken.rs: the account files; following.rs: what a browser takes.
//! - roots_port.rs, roots_kept.rs, roots_in_record.rs: the vault, the file keys, and the recovery
//!   roots no record takes the place of; set_by.rs: a version of an account kept beside it.
//! - other_accounts.rs: another account than this agent's under the same number, which is not taken.
//! - unsent_apart.rs: what a browser's own version of such an account still has to send.
//! - removal_note.rs, removals.rs, removed_copies.rs: accounts deleted while the installed agent was away.
//! - vault_drop.rs: when the browser may let its vault go, pure.
//! - The files follow the records, by kernel/kept_files.

mod accounts_port;
mod accounts_removed;
mod accounts_taken;
mod books;
mod following;
mod history_port;
mod hosting;
mod inbox_kept;
mod kernel_side;
pub(crate) mod known_accounts;
mod lease;
mod lend_rules;
mod manifest;
mod manifest_store;
mod manifest_weigh;
mod marks;
mod other_accounts;
mod page_records;
mod page_values;
mod ports;
mod reach;
mod recognised;
pub(crate) mod removal_note;
pub(crate) mod removals;
pub(crate) mod removed_copies;
mod respond;
mod roots_in_record;
mod roots_kept;
mod roots_port;
#[cfg(test)]
mod roots_support;
mod same_account;
mod same_server;
mod servers_word;
pub(crate) mod set_by;
mod side;
mod side_import;
mod side_removed;
mod side_restart;
mod side_sessions;
mod side_stored;
mod side_superseded;
mod side_take;
mod sign_out;
mod single_port;
mod standby;
mod take_rules;
mod takeover;
mod unreadable;
mod unsent;
mod unsent_apart;
mod unsent_superseded;
mod vault_drop;

use citadel_internal_service_types::{HandoverRefusal, LeaseHolder};

pub(crate) use lend_rules::{refused_export, with_a_lasting_lease};
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) use manifest_store::ManifestStore;
pub(crate) use ports::accounts_of_this_device;
pub(crate) use reach::Reach;
pub(crate) use respond::{failure, respond};
pub use standby::{ClaimRefused, Standby};

/// Which of the device's two agents this build is.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) const THIS_AGENT: LeaseHolder = LeaseHolder::InstalledAgent;
#[cfg(target_arch = "wasm32")]
pub(crate) const THIS_AGENT: LeaseHolder = LeaseHolder::InPageAgent;

/// Why a handover step was refused: the kind the page acts on, and words for a person. Never
/// the material.
pub(crate) type Refusal = (HandoverRefusal, String);
