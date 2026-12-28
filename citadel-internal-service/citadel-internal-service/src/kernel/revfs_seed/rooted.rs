//! What a handover needs of the accounts and their roots: which there are, what their roots give,
//! and an account record with this agent's roots in it. Over either agent's store.

use super::account;
use super::file_keys::FileKey;
use super::keyring::VaultKeys;
use super::records::SeedRecords;
use super::roots::Roots;
use super::Vault;
use async_trait::async_trait;
use citadel_sdk::prelude::{PersistenceHandler, Ratchet};

#[async_trait]
pub(crate) trait RootedAccounts: SeedRecords {
    /// The accounts of this device.
    async fn own(&self) -> Result<Vec<u64>, String>;
    /// The canonical domain of the account's server, which its file keys are bound to.
    async fn domain(&self, cid: u64) -> Result<String, String>;
    /// A pairing cut short left the account's older roots set aside (kernel/pairing/set_aside.rs).
    async fn has_roots_set_aside(&self, cid: u64) -> Result<bool, String>;
    /// The person removed the account from this device.
    async fn forget_roots(&self, cid: u64) -> Result<(), String>;
}

#[async_trait]
impl<R: Ratchet> RootedAccounts for PersistenceHandler<R, R> {
    async fn own(&self) -> Result<Vec<u64>, String> {
        let held = self.get_clients_metadata(None).await;
        let held = held.map_err(|err| err.into_string())?;
        Ok(crate::kernel::handover::accounts_of_this_device(&held))
    }

    async fn domain(&self, cid: u64) -> Result<String, String> {
        let domain = crate::kernel::recovery_domain::of_stored(self, cid).await?;
        Ok(domain.to_string())
    }

    async fn has_roots_set_aside(&self, cid: u64) -> Result<bool, String> {
        crate::kernel::pairing::set_aside::holds(self, cid).await
    }

    async fn forget_roots(&self, cid: u64) -> Result<(), String> {
        super::records::forget(self, cid).await
    }
}

/// The file key of each root in `roots`, current first; this agent holds each root.
pub(crate) fn keys_of(roots: &Roots, domain: &str, cid: u64) -> Result<Vec<FileKey>, String> {
    roots
        .all()
        .map(|root| Ok(FileKey::of(&account::key_of(root, domain, cid)?, true)))
        .collect()
}

/// The vault's keys, `None` without a vault: none is drawn to look at what an agent holds.
pub(crate) async fn ring(vault: &Vault) -> Result<Option<std::sync::Arc<VaultKeys>>, String> {
    match vault.stored().await? {
        Some(_) => vault.keys().await.map(Some),
        None => Ok(None),
    }
}

/// The roots of `cid` this agent can open in `records`.
pub(crate) async fn openable(
    vault: &Vault,
    records: &dyn SeedRecords,
    cid: u64,
) -> Result<Option<Roots>, String> {
    match ring(vault).await? {
        Some(keys) => account::openable(records, &keys, cid).await,
        None => Ok(None),
    }
}

/// The roots of `cid` that open in `records` with the keys of `ring`, another agent's vault, or with
/// this agent's. Nothing of `ring` is kept.
pub(crate) async fn openable_with(
    vault: &Vault,
    another: Option<&[u8]>,
    records: &dyn SeedRecords,
    cid: u64,
) -> Result<Vec<Roots>, String> {
    let another = another.map(VaultKeys::decode).transpose()?;
    let rings = [ring(vault).await?, another.map(std::sync::Arc::new)];
    let mut opened = Vec::new();
    for keys in rings.into_iter().flatten() {
        opened.extend(account::openable(records, &keys, cid).await?);
    }
    Ok(opened)
}

/// `first`'s roots, then `second`'s, written into `records` under this agent's current key.
pub(crate) async fn put_together(
    vault: &Vault,
    records: &dyn SeedRecords,
    cid: u64,
    mut first: Roots,
    second: Option<&Roots>,
) -> Result<(), String> {
    if let Some(second) = second {
        first.add(second);
    }
    account::save(records, &*vault.keys().await?, cid, &first).await
}

/// The person removed `cid` from this device: the keys kept outside its record go with it.
pub(crate) async fn forget(
    vault: &Vault,
    accounts: &dyn RootedAccounts,
    cid: u64,
) -> Result<(), String> {
    accounts.forget_roots(cid).await?;
    let _left = vault.change_file_keys(|keys| keys.forget(cid)).await?;
    Ok(())
}
