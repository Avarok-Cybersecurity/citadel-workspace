//! Versions of an account that are not the one running here, each sealed under this agent's vault
//! key: what a browser had written while the agent ran the account, and the record another one took
//! the place of, until the account has signed in again. None is lent, and none takes the place of a
//! running account. A new one that does not fit is not kept; no older one ever makes room.

use super::accounts_port::AccountsPort;
use super::manifest::digest;
use super::ports::store_error;
use super::Refusal;
use crate::kernel::p2p_kex::pins::{record_store_for, PeerKeyStore};
use crate::kernel::revfs_seed::record_seal::{open_record, seal_record};
use crate::kernel::revfs_seed::Vault;
use citadel_sdk::logging::{error, info, warn};
use citadel_sdk::prelude::{BackendType, Ratchet};
use serde::{Deserialize, Serialize};
use std::sync::{Arc, OnceLock};
use tokio::sync::Mutex;
use zeroize::Zeroizing;

/// Of one account, beside the one version that was replaced.
pub(super) const MOST_OF_ONE: usize = 4;
pub(super) const LARGEST: usize = 8 << 20;
const MOST_BYTES: usize = 32 << 20;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Version {
    /// A browser's, given while the account ran here.
    Browsers,
    /// This agent's own, before a browser's took its place.
    Replaced,
}

#[derive(Serialize, Deserialize, Clone)]
struct Kept {
    cid: u64,
    version: Version,
    of: [u8; 32],
    sealed: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Added {
    Kept,
    /// It is here already, or an older replaced one is.
    Held,
    NotKept(String),
}

#[derive(Default)]
pub(crate) struct SetBy {
    store: OnceLock<Arc<dyn PeerKeyStore>>,
    one_change: Mutex<()>,
}

impl SetBy {
    pub(crate) fn open(&self, backend: &BackendType) -> Result<(), String> {
        let store = record_store_for(backend, "set-by", "set-by.bin", "set-by.bin.tmp")?;
        let _first = self.store.set(store);
        Ok(())
    }

    fn store(&self) -> Result<&Arc<dyn PeerKeyStore>, String> {
        let closed = || "the account versions set by are not open".to_string();
        self.store.get().ok_or_else(closed)
    }

    async fn all(&self) -> Result<Result<Vec<Kept>, String>, String> {
        let Some(bytes) = self.store()?.load().await? else {
            return Ok(Ok(Vec::new()));
        };
        let read = bincode2::deserialize(&bytes);
        Ok(read.map_err(|why| format!("what was set by before does not read: {why}")))
    }

    async fn save(&self, all: &[Kept]) -> Result<(), String> {
        let bytes = bincode2::serialize(all).map_err(|why| why.to_string())?;
        self.store()?.save(bytes).await
    }

    /// Fails only where the store does.
    pub(crate) async fn add(
        &self,
        vault: &Vault,
        cid: u64,
        version: Version,
        record: &[u8],
    ) -> Result<Added, String> {
        let _one = self.one_change.lock().await;
        if let Err(closed) = self.store() {
            return Ok(Added::NotKept(closed));
        }
        let mut all = match self.all().await? {
            Ok(all) => all,
            Err(unread) => return Ok(Added::NotKept(unread)),
        };
        let of = digest(Some(record)).unwrap_or_default();
        let alike: Vec<&Kept> = all
            .iter()
            .filter(|kept| kept.cid == cid && kept.version == version)
            .collect();
        let replaced = version == Version::Replaced;
        if alike.iter().any(|kept| replaced || kept.of == of) {
            return Ok(Added::Held);
        }
        let bytes: usize = all.iter().map(|kept| kept.sealed.len()).sum();
        if alike.len() >= MOST_OF_ONE || record.len() > LARGEST || bytes + record.len() > MOST_BYTES
        {
            let why = format!(
                "{} version(s) of it are here, and {bytes} bytes of all accounts; this one has {}",
                alike.len(),
                record.len()
            );
            return Ok(Added::NotKept(why));
        }
        let sealed = seal_record(record, &*vault.keys().await?, cid)?;
        all.push(Kept {
            cid,
            version,
            of,
            sealed,
        });
        self.save(&all).await?;
        Ok(Added::Kept)
    }

    /// The versions of `cid` kept here, oldest first, as the records they were.
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) async fn opened(
        &self,
        vault: &Vault,
        cid: u64,
    ) -> Result<Vec<(Version, Zeroizing<Vec<u8>>)>, String> {
        let keys = vault.keys().await?;
        let all = self.all().await??;
        let own = all.iter().filter(|kept| kept.cid == cid);
        own.map(|kept| Ok((kept.version, open_record(&kept.sealed, &keys, cid)?)))
            .collect()
    }

    async fn drop_where(&self, gone: impl Fn(&Kept) -> bool) -> Result<(), String> {
        let _one = self.one_change.lock().await;
        if self.store.get().is_none() {
            return Ok(());
        }
        let mut all = self.all().await??;
        let before = all.len();
        all.retain(|kept| !gone(kept));
        match all.len() == before {
            true => Ok(()),
            false => self.save(&all).await,
        }
    }

    /// The account was removed from this device.
    pub(crate) async fn forget(&self, cid: u64) -> Result<(), String> {
        self.drop_where(|kept| kept.cid == cid).await
    }

    /// The server took the record that replaced the one before it.
    pub(crate) async fn signed_in(&self, cid: u64) {
        let gone = |kept: &Kept| kept.cid == cid && kept.version == Version::Replaced;
        if let Err(why) = self.drop_where(gone).await {
            warn!(target: "citadel", "[HANDOVER] {cid}: the version before the last one taken stays beside it: {why}");
        }
    }
}

impl<R: Ratchet> AccountsPort<R> {
    /// Keeps `record`, which is not to run here now, beside the account that does.
    pub(super) async fn set_by(
        &self,
        cid: u64,
        version: Version,
        record: &[u8],
    ) -> Result<(), Refusal> {
        let Some(set_by) = &self.set_by else {
            return Ok(());
        };
        let vault = self.roots.vault().map_err(store_error)?;
        let added = set_by.add(vault, cid, version, record).await;
        match added.map_err(store_error)? {
            Added::Kept => {
                info!(target: "citadel", "[HANDOVER] {cid}: a version of the account is kept beside the one that runs ({version:?})")
            }
            Added::Held => {}
            Added::NotKept(why) => {
                error!(target: "citadel", "[HANDOVER] {cid}: a version of the account is not kept beside the one that runs ({version:?}): {why}")
            }
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "set_by_tests.rs"]
mod tests;
