//! An account that begins on this device: registered, recovered, joined by pairing, or taken in
//! from a browser's copy. The SDK saves such an account over whatever is stored under its number,
//! so on an agent that does not know whose program asks, one begins only where none is held, and
//! one at a time. Decided before anything is sent or changed.

use super::ledger::{AccountProofs, Earned, Level};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{AccountRecordKey, InternalServiceRequest};
use citadel_sdk::prelude::Ratchet;
use parking_lot::Mutex;
use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;
use uuid::Uuid;

const BUSY: &str = "an account of that name is being set up on this device. Try again when it is \
     done";

/// How the account is to begin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Way {
    Named,
    /// By a grant to this connection, which may take the place of a leftover copy
    /// (device_pairing/leftover.rs) where the connection has shown that account.
    Paired(Uuid),
}

/// What the person can do where the account is held, what keeps everything first. A page that
/// reloads shows its copy of the account again. Read as it is: the pairing page puts words of its
/// own in place of a refusal that says "already holds an account".
pub(crate) fn held_here(name: &str, way: Way) -> String {
    let (first, last) = match way {
        Way::Named => (
            "Sign in to it, or choose another username",
            "To begin again under this name, remove the account from this device first",
        ),
        Way::Paired(_) => (
            "Reload the page and try again. If that does not help, sign in to the account",
            "Only if you cannot, remove the account from this device and then add this device",
        ),
    };
    format!(
        "This computer already has an account named {name}. {first}. {last}: removing it deletes \
         its conversations on this computer"
    )
}

#[derive(Default)]
pub(super) struct Changes {
    beginning: Mutex<BTreeSet<u64>>,
    /// The accounts removed since each request that is under way began.
    removed: Mutex<HashMap<Uuid, BTreeSet<u64>>>,
}

/// No other account begins under these numbers while this is held.
#[must_use]
pub(crate) struct Beginning {
    proofs: Arc<AccountProofs>,
    cids: BTreeSet<u64>,
    /// What a pairing shows: it says nothing more of an account that was held already.
    shows: Earned,
}

impl Beginning {
    pub(crate) fn shows(&self) -> Earned {
        self.shows
    }
}

impl Drop for Beginning {
    fn drop(&mut self) {
        let mut beginning = self.proofs.changes.beginning.lock();
        beginning.retain(|cid| !self.cids.contains(cid));
    }
}

/// A request that may show an account. What it shows is of the account as it was: one that was
/// removed meanwhile, and whatever began in its place, is not shown by it.
#[must_use]
pub(crate) struct Showing {
    proofs: Arc<AccountProofs>,
    id: Uuid,
}

impl Showing {
    pub(crate) fn earned(&self, connection: Uuid, cid: u64, by: Earned) {
        // Held until it is noted: a removal comes before it, or takes it away again.
        let removed = self.proofs.changes.removed.lock();
        if !removed
            .get(&self.id)
            .is_some_and(|gone| gone.contains(&cid))
        {
            self.proofs.earned(connection, cid, by);
        }
    }

    pub(crate) fn was_removed(&self, cid: u64) -> bool {
        let removed = self.proofs.changes.removed.lock();
        removed
            .get(&self.id)
            .is_some_and(|gone| gone.contains(&cid))
    }
}

impl Drop for Showing {
    fn drop(&mut self) {
        let _done = self.proofs.changes.removed.lock().remove(&self.id);
    }
}

impl AccountProofs {
    fn begin(self: &Arc<Self>, cids: BTreeSet<u64>) -> Result<Beginning, String> {
        let mut beginning = self.changes.beginning.lock();
        if !beginning.is_disjoint(&cids) {
            return Err(BUSY.to_string());
        }
        beginning.extend(&cids);
        Ok(Beginning {
            proofs: self.clone(),
            cids,
            shows: Earned::Secret,
        })
    }

    pub(crate) fn showing(self: &Arc<Self>) -> Showing {
        let id = Uuid::new_v4();
        let _new = self.changes.removed.lock().insert(id, BTreeSet::new());
        Showing {
            proofs: self.clone(),
            id,
        }
    }

    fn account_removed(&self, cid: u64) {
        for gone in self.changes.removed.lock().values_mut() {
            let _new = gone.insert(cid);
        }
        self.forget(cid);
    }
}

impl<T: IOInterface, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// `Ok(None)` on an agent that knows whose program asks.
    pub(crate) async fn begins(
        &self,
        username: &str,
        way: Way,
    ) -> Result<Option<Beginning>, String> {
        if self.connection_owner_checked {
            return Ok(None);
        }
        // As the SDK stores it (`ProposedCredentials::sanitize_names`).
        let name = username.trim();
        let accounts = self.remote().account_manager().get_persistence_handler();
        let cid = accounts.get_cid_by_username(name);
        let mut beginning = self.account_proofs.begin(BTreeSet::from([cid]))?;
        let unknown =
            |why: String| format!("could not check this device's accounts for {name}: {why}");
        let held = accounts
            .cid_is_registered(cid)
            .await
            .map_err(|err| unknown(err.into_string()))?;
        // One that is stored and does not load is held too.
        if held
            || accounts
                .accounts_not_loaded()
                .await
                .map_err(|err| unknown(err.into_string()))?
                .contains(&cid)
        {
            let shown = |by| self.account_proofs.may(by, cid, Level::HasCopy);
            if !matches!(way, Way::Paired(by) if shown(by)) {
                return Err(held_here(name, way));
            }
            beginning.shows = Earned::Copy;
        }
        Ok(Some(beginning))
    }

    /// `begins`, for the accounts in an import, which has its own rules for one that is held
    /// (kernel/handover/take_rules.rs).
    pub(crate) fn begins_from(
        &self,
        request: &InternalServiceRequest,
    ) -> Result<Option<Beginning>, (Uuid, String)> {
        let InternalServiceRequest::ImportAccountRecords {
            request_id,
            records,
            ..
        } = request
        else {
            return Ok(None);
        };
        if self.connection_owner_checked {
            return Ok(None);
        }
        let of = |key: &AccountRecordKey| match key {
            AccountRecordKey::Account { cid } => Some(*cid),
            _ => None,
        };
        let cids = records.records.iter().filter_map(|one| of(&one.key));
        let begins = self.account_proofs.begin(cids.collect());
        begins.map(Some).map_err(|why| (*request_id, why))
    }

    /// Account `cid` was deleted from this device. Whose name it is next is not known where the
    /// asker is not, so nothing the account kept of its peers waits for them there.
    pub(crate) fn account_removed(&self, cid: u64) {
        self.account_proofs.account_removed(cid);
        if let Some(pins) = self.p2p_kex_pins.get() {
            if !self.connection_owner_checked {
                pins.forget(cid);
            }
        }
    }
}

#[cfg(test)]
#[path = "begins_tests.rs"]
mod tests;
