//! A new vault key, and every account's roots sealed again under it, before this agent lends its
//! records: a browser may hold the current key from a copy that still carried the vault. Needs no
//! server, so it covers an account that is signed out or whose server is away.
//!
//! The new key is on the disk before anything is sealed under it, and no older key is dropped, so
//! wherever this stops, each account is in its old form or its new one, and the vault opens both.

use super::account::{self, SeedRecords};
use super::keyring::VaultKeys;
use super::Vault;
use std::collections::BTreeMap;

/// The accounts whose roots do not open, and why. Their records are left
/// as they are.
pub(crate) type Unopened = BTreeMap<u64, String>;

/// Fails only when the vault itself cannot be renewed; then no account has been touched.
pub(crate) async fn renew_and_reseal(
    vault: &Vault,
    records: &dyn SeedRecords,
    accounts: &[u64],
) -> Result<Unopened, String> {
    let _records = vault.accounts.records.lock().await;
    let keys = vault.renew().await?;
    Ok(resealed_all(records, &keys, accounts).await)
}

/// The same, for a vault that never left this agent: an account may have come back in an older
/// form (a power loss, a backup put back, a browser's copy).
pub(crate) async fn seal_under_the_current(
    vault: &Vault,
    records: &dyn SeedRecords,
    accounts: &[u64],
) -> Result<Unopened, String> {
    let _records = vault.accounts.records.lock().await;
    let keys = vault.keys().await?;
    Ok(resealed_all(records, &keys, accounts).await)
}

async fn resealed_all(records: &dyn SeedRecords, keys: &VaultKeys, accounts: &[u64]) -> Unopened {
    let mut unopened = Unopened::new();
    for cid in accounts {
        if let Err(why) = resealed(records, keys, *cid).await {
            let _none = unopened.insert(*cid, why);
        }
    }
    unopened
}

/// At this agent's start, for every account it can open without a sign-in: an account from an
/// agent before the second entry (records.rs) gets it now, so a root it still has stays even if
/// that agent is put back. An account that does not open is left as it is.
pub(crate) async fn hold_every_root(
    vault: &Vault,
    records: &dyn SeedRecords,
    accounts: &[u64],
) -> Result<Unopened, String> {
    let _records = vault.accounts.records.lock().await;
    let mut unopened = Unopened::new();
    // Without a vault there is nothing to open, and none is drawn for it.
    if vault.stored().await?.is_none() {
        return Ok(unopened);
    }
    let keys = vault.keys().await?;
    for cid in accounts {
        if let Err(why) = account::reseal(records, &keys, *cid).await {
            let _none = unopened.insert(*cid, why);
        }
    }
    Ok(unopened)
}

async fn resealed(records: &dyn SeedRecords, keys: &VaultKeys, cid: u64) -> Result<(), String> {
    let _changed = account::reseal(records, keys, cid).await?;
    let only_the_new = VaultKeys::of(keys.current.clone());
    account::sealed_only_under(records, &only_the_new, cid).await
}

#[cfg(test)]
#[path = "renewal_tests.rs"]
mod tests;
