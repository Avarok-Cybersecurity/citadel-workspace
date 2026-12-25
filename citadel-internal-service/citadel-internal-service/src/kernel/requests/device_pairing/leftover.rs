//! The copy of the grant's account this device may still hold: the facts kernel/pairing/
//! replace.rs decides on, and the name held while the copy is replaced.

use crate::kernel::p2p_kex::standing::Standing;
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

/// Why a device that holds the account in full is not paired as a sign-in window: a window's own
/// root and standing would take the place of the ones that open the account's files.
const FULL_DEVICE: &str = "This device already has this account with its files, so it can't be \
     added again just to sign in. Open the account here instead, or remove it from this device \
     first.";

/// `Ok` when a sign-in window may be paired as `cid` here.
pub(super) async fn check_for_a_window<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Result<(), String> {
    let accounts = this.remote().account_manager();
    let held = accounts
        .get_username_by_cid(cid)
        .await
        .map_err(|err| err.into_string())?
        .is_some();
    window_may_join(held, this.device_standings()?.get(cid).as_ref())
}

/// An account from before devices has no standing, and is held in full.
fn window_may_join(held: bool, standing: Option<&Standing>) -> Result<(), String> {
    match (held, standing) {
        (false, _) | (true, Some(Standing::SignInWindow(_))) => Ok(()),
        (true, _) => Err(FULL_DEVICE.to_string()),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kernel::p2p_kex::standing::{IdentityStanding, SignInWindowStanding};

    #[test]
    fn a_device_that_holds_the_account_in_full_is_not_paired_as_a_window() {
        let id = [1; 16];
        let root = Standing::Identity(IdentityStanding::first_device(id));
        let window = Standing::SignInWindow(SignInWindowStanding {
            device_id: id,
            app: "app".to_string(),
        });
        assert!(window_may_join(true, None).is_err(), "from before devices");
        assert!(window_may_join(true, Some(&root)).is_err());
        assert!(
            window_may_join(true, Some(&window)).is_ok(),
            "a window again"
        );
        assert!(window_may_join(false, None).is_ok(), "a new device");
    }
}
