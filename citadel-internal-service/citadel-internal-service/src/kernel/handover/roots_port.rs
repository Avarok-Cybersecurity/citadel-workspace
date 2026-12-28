//! The vault, the file keys, and what becomes of an account's recovery roots when records move.
//!
//! The installed agent never sends its vault: it hands over the file key of every root it holds,
//! and says which. A browser sends its vault with its accounts, so the installed agent can add
//! their roots to its own. Neither ever drops a root: where the two differ, both keep theirs, and
//! the browser lets its vault go only after a later copy shows that the installed agent holds
//! every root in it (vault_drop.rs).

use super::manifest::{digest, RecordDigest};
use super::ports::{store_error, RecordPort, Stored};
use super::vault_drop::{may_drop, Copy, HeldAccount, HeldRoots, Stays};
use super::Refusal;
use crate::kernel::revfs_seed::rooted::{forget, keys_of, openable, RootedAccounts};
use crate::kernel::revfs_seed::{
    renew_and_reseal, seal_under_the_current, FileKey, FileKeys, SeedRecords, Vault,
};
use async_trait::async_trait;
use citadel_internal_service_types::{AccountRecordKey, LeaseHolder};
use citadel_sdk::logging::{info, warn};
use parking_lot::Mutex;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use zeroize::Zeroizing;

/// The vault once the node has it; the handover is answered only after the node is up.
pub(super) type HeldVault = Arc<std::sync::OnceLock<Vault>>;

pub(crate) struct RootsPort {
    pub me: LeaseHolder,
    pub vault: HeldVault,
    pub accounts: Arc<dyn RootedAccounts>,
    /// The accounts the last lend leaves out, and what was last said of the vault.
    left_out: Mutex<BTreeSet<u64>>,
    said: Mutex<Option<Stays>>,
}

impl RootsPort {
    pub(super) fn new(
        me: LeaseHolder,
        vault: HeldVault,
        accounts: Arc<dyn RootedAccounts>,
    ) -> Self {
        Self {
            me,
            vault,
            accounts,
            left_out: Mutex::default(),
            said: Mutex::default(),
        }
    }

    pub(super) fn vault(&self) -> Result<&Vault, String> {
        self.vault
            .get()
            .ok_or_else(|| "the agent's RE-VFS vault is not set up".to_string())
    }

    /// The file key of every root of `cid` this agent opens; none for an account without.
    async fn own_keys(&self, cid: u64) -> Result<Vec<FileKey>, String> {
        let records: &dyn SeedRecords = self.accounts.as_ref();
        match openable(self.vault()?, records, cid).await? {
            Some(roots) => keys_of(&roots, &self.accounts.domain(cid).await?, cid),
            None => Ok(Vec::new()),
        }
    }

    /// For each account here, its own roots' keys, then those another agent handed over.
    async fn every_key(&self) -> Result<FileKeys, String> {
        let handed = self.vault()?.file_keys().await?;
        let left_out = self.left_out.lock().clone();
        let mut every = FileKeys::default();
        for cid in self.accounts.own().await? {
            if left_out.contains(&cid) {
                continue;
            }
            let mut keys = self.own_keys(cid).await.unwrap_or_else(|why| {
                warn!(target: "citadel", "[HANDOVER] {cid}: its recovery roots could not be read, and only keys handed over before are given: {why}");
                Vec::new()
            });
            keys.extend(handed.of(cid).iter().map(FileKey::without_root));
            if !keys.is_empty() {
                every.add(cid, &keys);
            }
        }
        Ok(every)
    }

    /// The person removed the account from this device.
    pub(super) async fn forget(&self, cid: u64) -> Result<(), String> {
        forget(self.vault()?, self.accounts.as_ref(), cid).await
    }

    async fn held(&self) -> Result<Vec<HeldAccount>, String> {
        let handed = self.vault()?.file_keys().await?;
        let mut held = Vec::new();
        for cid in self.accounts.own().await? {
            let roots = match self.accounts.has_roots_set_aside(cid).await {
                Ok(false) => match self.own_keys(cid).await {
                    Ok(keys) if keys.is_empty() => HeldRoots::NoneOpen,
                    Ok(keys) => HeldRoots::Open(keys),
                    Err(why) => HeldRoots::Unknown(why),
                },
                Ok(true) => HeldRoots::Unknown("a pairing of it is not finished".to_string()),
                Err(why) => HeldRoots::Unknown(why),
            };
            let handed = handed.of(cid).to_vec();
            held.push(HeldAccount { cid, roots, handed });
        }
        Ok(held)
    }

    /// Says why the vault stays, once for as long as it stays for the same reason. Accounts are
    /// named by number, and no key or root is ever in the line.
    fn say(&self, stays: Stays) {
        let mut said = self.said.lock();
        if said.as_ref() == Some(&stays) {
            return;
        }
        match &stays {
            Stays::Copy(why) => {
                info!(target: "citadel", "[HANDOVER] this browser keeps its vault: {why}")
            }
            Stays::Accounts(accounts) => {
                for (cid, why) in accounts {
                    warn!(target: "citadel", "[HANDOVER] this browser keeps its vault because of account {cid}: {why}");
                }
            }
        }
        *said = Some(stays);
    }
}

#[async_trait]
impl RecordPort for RootsPort {
    fn owns(&self, key: AccountRecordKey) -> bool {
        matches!(
            key,
            AccountRecordKey::RevfsVault | AccountRecordKey::FileKeys
        )
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        let mut stored = Stored::new();
        if self.me == LeaseHolder::InPageAgent {
            let ring = self.vault().map_err(store_error)?.stored().await;
            if let Some(ring) = ring.map_err(store_error)? {
                let _none = stored.insert(AccountRecordKey::RevfsVault, ring.to_vec());
            }
        }
        let keys = self.every_key().await.map_err(store_error)?;
        if !keys.is_empty() {
            let bytes = keys.encode().map_err(store_error)?;
            let _none = stored.insert(AccountRecordKey::FileKeys, bytes.to_vec());
        }
        Ok(stored)
    }

    /// Both are added to what is held, never put in its place, so the digest is of what was SENT:
    /// what this agent holds beside it is its own change, stamped and sent back when it writes.
    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        let Some(bytes) = bytes.map(Zeroizing::new) else {
            return Ok(digest(self.stored().await?.get(&key).map(Vec::as_slice)));
        };
        let vault = self.vault().map_err(store_error)?;
        if key == AccountRecordKey::RevfsVault {
            vault.adopt(&bytes).await.map_err(store_error)?;
            return Ok(digest(Some(bytes.as_slice())));
        }
        let incoming = FileKeys::decode(&bytes).map_err(store_error)?;
        let follows = self.me == LeaseHolder::InPageAgent;
        let _stored = vault
            .change_file_keys(|keys| match follows {
                true => keys.follow(&incoming),
                false => keys.add_all_without_roots(&incoming),
            })
            .await
            .map_err(store_error)?;
        Ok(digest(Some(bytes.as_slice())))
    }

    /// The installed agent keeps its vault to itself, and a browser that let its own go did not
    /// remove the installed agent's.
    fn absent_but_not_removed(&self, key: AccountRecordKey) -> bool {
        self.owns(key)
    }

    async fn gave_away(&self, key: AccountRecordKey, bytes: &[u8]) -> Result<bool, Refusal> {
        match key {
            AccountRecordKey::RevfsVault => {
                let vault = self.vault().map_err(store_error)?;
                vault.current_is_in(bytes).await.map_err(store_error)
            }
            _ => Ok(false),
        }
    }

    /// Every account's roots under a key that never left this agent, before anything is lent.
    async fn before_lending(
        &self,
        vault_left: bool,
    ) -> Result<Option<BTreeMap<u64, String>>, Refusal> {
        if self.me != LeaseHolder::InstalledAgent {
            return Ok(None);
        }
        let vault = self.vault().map_err(store_error)?;
        let own = self.accounts.own().await.map_err(store_error)?;
        let records: &dyn SeedRecords = self.accounts.as_ref();
        let sealed = match vault_left {
            true => renew_and_reseal(vault, records, &own).await,
            false => seal_under_the_current(vault, records, &own).await,
        };
        let unopened = sealed.map_err(store_error)?;
        *self.left_out.lock() = unopened.keys().copied().collect();
        Ok(Some(unopened))
    }

    async fn taken_in(&self, copy: &Copy) -> Result<bool, Refusal> {
        if self.me != LeaseHolder::InPageAgent {
            return Ok(false);
        }
        let vault = self.vault().map_err(store_error)?;
        if vault.stored().await.map_err(store_error)?.is_none() {
            return Ok(true);
        }
        let held = self.held().await.map_err(store_error)?;
        if let Err(stays) = may_drop(copy, &held) {
            self.say(stays);
            return Ok(false);
        }
        vault.drop_keys().await.map_err(store_error)?;
        info!(target: "citadel", "[HANDOVER] this browser's copy no longer holds the vault: the installed agent holds every recovery root in it");
        *self.said.lock() = None;
        Ok(true)
    }
}

#[cfg(test)]
#[path = "roots_port_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "file_keys_unstamped_tests.rs"]
mod unstamped_tests;
