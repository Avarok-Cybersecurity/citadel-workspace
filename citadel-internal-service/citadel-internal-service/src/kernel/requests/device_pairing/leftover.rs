//! The copy of the grant's account this device may still hold: the facts kernel/pairing/
//! replace.rs decides on, and the name held while the copy is replaced.

use crate::kernel::pairing::replace::{may_replace, same_server_key, Held};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use parking_lot::Mutex;
use std::collections::HashSet;
use std::sync::Arc;

/// No sign-in to the account starts here while this is held (requests/connect.rs, GUARD 1).
pub(super) struct NameHeld {
    connecting: Arc<Mutex<HashSet<String>>>,
    username: String,
}

impl NameHeld {
    pub(super) fn take(
        connecting: &Arc<Mutex<HashSet<String>>>,
        username: &str,
    ) -> Result<Self, String> {
        if !connecting.lock().insert(username.to_string()) {
            return Err(format!(
                "this device is already signing in to an account named {username}"
            ));
        }
        Ok(Self {
            connecting: connecting.clone(),
            username: username.to_string(),
        })
    }
}

impl Drop for NameHeld {
    fn drop(&mut self) {
        let _held = self.connecting.lock().remove(&self.username);
    }
}

/// `Ok` when this device holds no account under `cid`, or a copy the grant for `username` at
/// `server_host` may replace.
pub(super) async fn check<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    username: &str,
    server_host: &str,
) -> Result<(), String> {
    let remote = this.remote();
    let held = remote
        .account_manager()
        .get_username_by_cid(cid)
        .await
        .map_err(|err| err.into_string())?;
    let Some(held) = held else {
        return Ok(());
    };
    let Some(server) = crate::kernel::account_server::account_server(remote, cid).await? else {
        return Ok(());
    };
    let held = Held {
        username: held,
        server,
        session: this.server_connection_map.read().contains_key(&cid),
    };
    may_replace(&held, username, server_host)?;
    let Some(pin) = crate::kernel::identity::pin::load(remote, cid).await? else {
        return Ok(());
    };
    let (published, _node) =
        crate::kernel::requests::identity::register::discover(this, server_host)
            .await
            .map_err(|err| {
                format!(
                    "this device already holds an account named {username}, and the key of \
                 {server_host} could not be checked: {err}"
                )
            })?;
    same_server_key(&pin, &published.server_key)
}
