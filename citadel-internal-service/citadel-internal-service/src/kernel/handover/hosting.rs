//! A running agent whose accounts another one may have run meanwhile: at its start, and while it
//! takes their records or gives its own away. An account's ILM reads what it goes on from once,
//! as it starts, and from then on writes it back whole, so it must not run while its store is
//! replaced, nor once it was copied for another agent to go on from.

use super::accounts_of_this_device;
use crate::kernel::revfs_seed::{hold_every_root, Vault};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::{error, warn};
use citadel_sdk::prelude::Ratchet;

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Before any account signs in.
    pub(crate) async fn was_away(&self) {
        let now = crate::kernel::resume::wall_clock_ms();
        self.open_the_list(now).await;
        self.hold_every_root().await;
        self.note_the_accounts().await;
        let told = match self.handover_side() {
            Ok(side) => match side.was_away(now).await {
                Ok(()) => side.restarted(now).await,
                away => away,
            },
            Err(refusal) => Err(refusal),
        };
        if let Err((_, why)) = told {
            error!(target: "citadel", "[HANDOVER] the accounts could not be told that another agent may have run them: {why}");
        }
    }

    /// Before any import is answered: reading the accounts remembers them (accounts_taken.rs).
    async fn note_the_accounts(&self) {
        let read = match self.handover_side() {
            Ok(side) => side.stored().await.map(drop),
            Err(refusal) => Err(refusal),
        };
        if let Err((_, why)) = read {
            error!(target: "citadel", "[HANDOVER] the accounts were not looked over at the start: {why}");
        }
    }

    async fn open_the_list(&self, now_ms: u64) {
        let Some(remote) = &self.remote else {
            return;
        };
        let backend = remote.account_manager().get_backend_type();
        if let Err(why) = self.set_by.open(backend) {
            error!(target: "citadel", "[HANDOVER] versions of accounts cannot be kept beside them: {why}");
        }
        if let Err(why) = self.known_accounts.open(backend) {
            error!(target: "citadel", "[HANDOVER] the accounts' signing keys cannot be remembered beside them: {why}");
        }
        if let Err(why) = self.removals.open(backend) {
            error!(target: "citadel", "[HANDOVER] the list of removed accounts could not be opened: {why}");
        }
        if let Err(why) = self.record_copies.open(backend, now_ms).await {
            error!(target: "citadel", "[RECORDS] the list of copies could not be opened: {why}");
        }
    }

    /// Before the lease goes on under a new generation: what this writes is stamped under the one
    /// before, so what another agent did with an account since still outranks it. Not while that
    /// agent is the writer: a change made here then could not be exported.
    async fn hold_every_root(&self) {
        let ours = match self.handover_side() {
            Ok(side) => !matches!(side.lease().await, Ok(Some(held)) if held.holder != side.me),
            Err(_) => false,
        };
        let (Some(vault), Some(remote), true) = (self.revfs_vault.get(), &self.remote, ours) else {
            return;
        };
        let accounts = remote.account_manager().get_persistence_handler();
        let done = match accounts.get_clients_metadata(None).await {
            Ok(held) => {
                let own = accounts_of_this_device(&held);
                keys_without_an_account(vault, &own).await;
                hold_every_root(vault, accounts, &own).await
            }
            Err(err) => Err(err.into_string()),
        };
        match done {
            Ok(unopened) => {
                for (cid, why) in unopened {
                    warn!(target: "citadel", "[RE-VFS] {cid}: its roots were left as they are at the start: {why}");
                }
            }
            Err(why) => {
                error!(target: "citadel", "[RE-VFS] the accounts' roots were not looked over at the start: {why}")
            }
        }
    }
}

/// Kept, and never sent: an account may be missing because its record cannot be read, or because
/// a backup was put back, and these may be the only keys to its files. They go when the person
/// removes the account.
async fn keys_without_an_account(vault: &Vault, own: &[u64]) {
    let here = match vault.file_keys().await {
        Ok(keys) => keys,
        Err(why) => {
            return warn!(target: "citadel", "[RE-VFS] the file keys beside the vault could not be read and are left as they are: {why}")
        }
    };
    for cid in here.accounts().filter(|cid| !own.contains(cid)) {
        warn!(target: "citadel", "[RE-VFS] file keys of account {cid}, which is not here, are kept");
    }
}
