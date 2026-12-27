//! Each account's RE-VFS key (SA-10): objects the account stores on its server, or with a peer,
//! are sealed on this device under a key derived from a root the server never holds.
//!
//! The root is the seed the account's recovery phrase encodes, so the phrase recovers the files
//! too. It is stored sealed when a registration issues the phrase or the phrase recovers the
//! account here (account.rs); an account with no stored root has no key. A Connect establishes
//! the account's key before it dials (`session_key`), and the node reads it from the session map
//! (`key_source`), so a key lives exactly as long as its session. Regenerating the phrase
//! retires the old root and re-keys every indexed object (index.rs, rekey.rs, node.rs).

mod account;
mod dialing;
mod file_keys;
pub(crate) mod hooks;
pub(crate) mod index;
mod keyring;
mod node;
mod node_ports;
mod putting;
pub(crate) mod record_seal;
pub(crate) mod records;
mod rekey;
mod renewal;
mod root_state;
mod roots;
mod seal;
mod session_key;
mod set_aside;
mod usage;
mod vault;
mod vault_stores;

pub(crate) use account::{Adopt, NO_ROOT};
pub(crate) use file_keys::{FileKey, FileKeys};
pub(crate) use records::{InRecord, SeedRecords};
pub(crate) mod rooted;
pub(crate) use dialing::Dialing;
pub(crate) use node::resume;
#[cfg(test)]
pub(crate) use records::Entry;
pub(crate) use renewal::{hold_every_root, renew_and_reseal, seal_under_the_current};
pub(crate) use root_state::{needs_root, root_state};
pub(crate) use roots::Roots;
pub(crate) use session_key::{phrase_key, seed_of_words, session_key};
pub(crate) use usage::UseToken;
/// Why a store, pull or delete is refused while the account is re-keyed: try again after.
pub use usage::REKEYING;

/// Why a pull of an object still sealed under a replaced phrase's root is refused for now (a
/// re-key is started): try again after.
pub const AWAITS_REKEY: &str = "This file is still sealed under the account's previous \
     recovery phrase and is being sealed again under the new one; try again shortly";
pub(crate) use vault::Vault;
pub use vault::{vault_for, FsRevfsVault, MemoryRevfsVault, RevfsVaultStore};
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) use vault_stores::{FILE_KEYS, VAULT};

use crate::kernel::Connection;
use citadel_sdk::prelude::{NodeRemote, Ratchet, RevfsKey, RevfsKeySource};
use index::{IndexEntry, Location};
use parking_lot::RwLock;
use std::collections::HashMap;
use std::sync::Arc;

const NO_VAULT: &str = "this agent has no RE-VFS vault (CitadelWorkspaceService::revfs_key_source)";

fn vault_of(vault: Option<&Vault>) -> Result<&Vault, String> {
    vault.ok_or_else(|| NO_VAULT.to_string())
}

/// Takes the seed of the phrase that was just issued for, or typed to recover, account `cid`
/// as its root (`how`). Before anything can use a key: never sent anywhere, never logged.
pub(crate) async fn adopt_phrase<R: Ratchet>(
    vault: Option<&Vault>,
    remote: &NodeRemote<R>,
    cid: u64,
    seed: &[u8; 32],
    how: Adopt,
) -> Result<(), String> {
    let vault = vault_of(vault)?;
    let keys = vault.keys().await?;
    let _records = vault.accounts.records.lock().await;
    account::adopt(remote, &keys, cid, seed, how).await
}

/// A regenerated phrase's seed becomes the account's root; the one it replaces is retired, and
/// kept, while the objects this device stored under it are re-keyed (`resume`). The new root's key, for the
/// session to store under from now on.
pub(crate) async fn rotate<R: Ratchet>(
    vault: Option<&Vault>,
    remote: &NodeRemote<R>,
    cid: u64,
    seed: &[u8; 32],
) -> Result<RevfsKey, String> {
    let vault = vault_of(vault)?;
    let keys = vault.keys().await?;
    let domain = crate::kernel::recovery_domain::of_account(remote, cid).await?;
    let _records = vault.accounts.records.lock().await;
    let mut held = account::load(remote, &keys, cid)
        .await?
        .ok_or_else(|| NO_ROOT.to_string())?;
    held.rotate(seed);
    account::save(remote, &keys, cid, &held).await?;
    account::key_of(seed, &domain.to_string(), cid)
}

/// Every root `cid` holds here (`Roots::encode`), for a grant sealed to a new device of the
/// account the person confirmed (kernel/pairing): the one way a root leaves this agent.
pub(crate) async fn export_roots<R: Ratchet>(
    vault: Option<&Vault>,
    remote: &NodeRemote<R>,
    cid: u64,
) -> Result<zeroize::Zeroizing<Vec<u8>>, String> {
    let vault = vault_of(vault)?;
    let keys = vault.keys().await?;
    let _records = vault.accounts.records.lock().await;
    let held = account::load(remote, &keys, cid)
        .await?
        .ok_or_else(|| NO_ROOT.to_string())?;
    Ok(held.encode())
}

/// Takes the roots a pairing grant carried (`export_roots`) as `cid`'s, on the device that just
/// enrolled in the account; what it held of the account before opens its own files still.
pub(crate) async fn import_roots<R: Ratchet>(
    vault: Option<&Vault>,
    remote: &NodeRemote<R>,
    cid: u64,
    encoded: &[u8],
) -> Result<(), String> {
    let roots = roots::Roots::decode(encoded)
        .ok_or_else(|| "the grant's RE-VFS roots are malformed".to_string())?;
    let vault = vault_of(vault)?;
    let keys = vault.keys().await?;
    let _records = vault.accounts.records.lock().await;
    account::put_first(remote, &keys, cid, roots).await
}

/// Gives `cid` on this device a fresh root of its own, for a sign-in window: its sessions need a
/// RE-VFS key, and this one opens none of the account's files (it was handed no roots). A root
/// already here stays as it is: a throwaway one is never put before an account's own.
pub(crate) async fn own_throwaway_root<R: Ratchet>(
    vault: Option<&Vault>,
    remote: &NodeRemote<R>,
    cid: u64,
) -> Result<(), String> {
    let mut seed = zeroize::Zeroizing::new([0u8; seal::SEED_LEN]);
    getrandom::fill(seed.as_mut_slice()).map_err(|err| format!("no OS randomness: {err}"))?;
    let vault = vault_of(vault)?;
    let keys = vault.keys().await?;
    let _records = vault.accounts.records.lock().await;
    account::adopt(remote, &keys, cid, &seed, Adopt::IfAbsent).await
}

/// A store of `cid`'s completed: `entry` names it in the account's index.
pub(crate) async fn record_store<R: Ratchet>(
    vault: Option<&Vault>,
    remote: &NodeRemote<R>,
    cid: u64,
    entry: IndexEntry,
) -> Result<(), String> {
    let vault = vault_of(vault)?;
    let _records = vault.accounts.records.lock().await;
    index::update(remote, cid, |index| index.upsert(entry)).await
}

/// A delete (or a take) of `cid`'s succeeded: the object is no longer in its index.
pub(crate) async fn forget<R: Ratchet>(
    vault: Option<&Vault>,
    remote: &NodeRemote<R>,
    cid: u64,
    location: Location,
    path: &str,
) -> Result<(), String> {
    let vault = vault_of(vault)?;
    let _records = vault.accounts.records.lock().await;
    index::update(remote, cid, |index| index.remove(location, path))
        .await
        .map(|_removed| ())
}

/// Whether the object at `location`/`path` still waits to be re-keyed: it is sealed under a
/// retired root, which the session's key does not open.
pub(crate) async fn awaits_rekey<R: Ratchet>(
    remote: &NodeRemote<R>,
    cid: u64,
    location: Location,
    path: &str,
    current: &RevfsKey,
) -> Result<bool, String> {
    let index = index::load(remote, cid).await?;
    Ok(index
        .get(location, path)
        .is_some_and(|entry| entry.key_id != current.id() || entry.stage != index::Stage::Settled))
}

/// A store, pull or delete of `cid` begins: refused while the account is re-keyed. No vault, no
/// RE-VFS key: the SDK refuses the request itself.
pub(crate) fn begin_use(vault: Option<&Vault>, cid: u64) -> Result<Option<UseToken>, String> {
    vault.map(|vault| vault.accounts.begin_use(cid)).transpose()
}

/// The node's key source: the key of each recorded session, or of a session being dialled
/// (`dialing`), none for any other account.
pub(crate) fn key_source<R: Ratchet>(
    sessions: Arc<RwLock<HashMap<u64, Connection<R>>>>,
    dialing: Dialing,
) -> impl RevfsKeySource + 'static {
    move |cid: u64| {
        let recorded = sessions
            .read()
            .get(&cid)
            .map(|session| session.revfs_key.clone());
        recorded.or_else(|| dialing.key(cid))
    }
}

#[cfg(test)]
#[path = "key_source_tests.rs"]
mod key_source_tests;
