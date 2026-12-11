//! Adding a device to an account by QR code (the SDK's `device_pairing`): the new device's
//! offer, the primary's answer, a short code both people compare, and a grant sealed to the new
//! device that enrols it with the server (`DeviceEnrolmentExt`) and signs it in with no password.
//! The page moves every blob through the tenant's drop box; the agent does no HTTP.
//!
//! - `codec.rs`: the blobs and the QR text.
//! - `join.rs` / `approve.rs`: the two sides' steps, pure; `handover.rs`: the old primary's.
//! - `pending.rs`: the pairings under way, in memory.
//! - `replace.rs` / `set_aside.rs`: whether a leftover copy of the account gives way, and what it
//!   kept, carried over.
//!
//! The grant carries the account's RE-VFS roots, so the new device opens the account's files:
//! the one place a root leaves an agent, sealed to a device the person confirmed. In a handover
//! it also carries the identity root.

pub(crate) mod approve;
pub(crate) mod codec;
pub(crate) mod handover;
pub(crate) mod join;
pub(crate) mod pending;
pub(crate) mod replace;
pub(crate) mod set_aside;

use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use citadel_user::device_roster::DeviceSignIn;

/// The sign-in key of `username`'s account, if this device enrolled in it. An agent with no
/// standings enrolled in nothing.
pub(crate) fn enrolled_sign_in<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    username: &str,
) -> Result<Option<DeviceSignIn>, String> {
    let Some(standings) = this.p2p_kex_standings.get() else {
        return Ok(None);
    };
    let cid = this
        .remote()
        .account_manager()
        .get_persistence_handler()
        .get_cid_by_username(username);
    standings
        .sign_in(cid)
        .map(|secret| {
            DeviceSignIn::from_bytes(&secret.0).map_err(|err| {
                format!(
                    "this device's sign-in for {username} is damaged: {}",
                    err.into_string()
                )
            })
        })
        .transpose()
}
