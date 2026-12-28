//! How a root becomes an account's current one. Every root it had stays with it.

use super::account::{load, openable, save};
use super::keyring::VaultKeys;
use super::records::SeedRecords;
use super::roots::Roots;
use super::seal::SEED_LEN;

/// How a phrase's seed is taken as the account's root.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Adopt {
    /// The phrase was just issued, or just recovered the account here: it is the root.
    Replace,
    /// This device already holds the account: what it stores is kept.
    IfAbsent,
}

/// Takes `seed` (the phrase's) as the account's current root, as `how` says.
pub(crate) async fn adopt(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
    seed: &[u8; SEED_LEN],
    how: Adopt,
) -> Result<(), String> {
    if how == Adopt::IfAbsent {
        if openable(records, keys, cid).await?.is_some() {
            return Ok(());
        }
        // Refused where there are some and none opens: they are the account's own.
        let _none = load(records, keys, cid).await?;
    }
    put_first(records, keys, cid, Roots::new(seed)).await
}

/// `roots` become `cid`'s, current first, and every root it held here is kept as a retired one.
pub(crate) async fn put_first(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
    mut roots: Roots,
) -> Result<(), String> {
    if let Some(held) = openable(records, keys, cid).await? {
        roots.add(&held);
    }
    save(records, keys, cid, &roots).await
}
