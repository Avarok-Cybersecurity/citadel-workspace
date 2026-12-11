//! Each account's RE-VFS roots, kept sealed in the account's own byte map beside
//! `_AGENT_SERVER_HOST` (server_host.rs). They are persisted and deleted with the account, and
//! no `LocalDB*` request can reach them. The current root is the seed the account's recovery
//! phrase encodes: stored when the registration issued the phrase, or when the phrase recovered
//! the account on this device. Nothing here draws one: an account with no stored root has no
//! RE-VFS key. A root never leaves the agent but in one way: sealed in a pairing grant to a new
//! device of the same account, after the person confirmed the pairing's code on both devices
//! (kernel/pairing). Only the key derived from it reaches the SDK, and neither is logged.

use super::keyring::VaultKeys;
use super::roots::Roots;
use super::seal::{self, SeedSealError, NONCE_LEN, SEED_LEN};
use async_trait::async_trait;
use citadel_sdk::prelude::{NodeRemote, Ratchet, RevfsKey};

const KEY: &str = "_AGENT_REVFS_SEED";
const SUB_KEY: &str = "roots";
const SELF_PEER_CID: u64 = 0;

/// Why an account has no RE-VFS key on this device: none of its roots was ever stored here.
pub(crate) const NO_ROOT: &str = "This device holds no recovery-phrase root for the account, so \
     its files cannot be opened here: recover the account on this device with its recovery phrase";

/// Where an account's sealed roots are kept.
#[async_trait]
pub(crate) trait SeedRecords: Send + Sync {
    async fn load(&self, cid: u64) -> Result<Option<Vec<u8>>, String>;
    async fn store(&self, cid: u64, sealed: Vec<u8>) -> Result<(), String>;
}

#[async_trait]
impl<R: Ratchet> SeedRecords for NodeRemote<R> {
    async fn load(&self, cid: u64) -> Result<Option<Vec<u8>>, String> {
        self.account_manager()
            .get_persistence_handler()
            .get_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY)
            .await
            .map_err(|err| err.into_string())
    }

    async fn store(&self, cid: u64, sealed: Vec<u8>) -> Result<(), String> {
        self.account_manager()
            .get_persistence_handler()
            .store_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY, sealed)
            .await
            .map(|_previous| ())
            .map_err(|err| err.into_string())
    }
}

/// How a phrase's seed is taken as the account's root.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Adopt {
    /// The phrase was just issued, or just recovered the account here: it is the root.
    Replace,
    /// This device already holds the account: what it stores is kept.
    IfAbsent,
}

pub(crate) async fn load(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
) -> Result<Option<Roots>, String> {
    Ok(open(records, keys, cid).await?.map(|(roots, _older)| roots))
}

/// The roots, and whether a key other than the vault's current one opened them: the vault tries
/// each it holds (keyring.rs), current first.
async fn open(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
) -> Result<Option<(Roots, bool)>, String> {
    let Some(sealed) = records.load(cid).await? else {
        return Ok(None);
    };
    for (at, key) in keys.all().enumerate() {
        match seal::open(&sealed, key, cid) {
            Ok(plain) => {
                return Roots::decode(&plain)
                    .map(|roots| Some((roots, at > 0)))
                    .ok_or_else(|| malformed(cid))
            }
            Err(SeedSealError::DoesNotOpen) => {}
            Err(SeedSealError::Malformed) => return Err(malformed(cid)),
        }
    }
    Err(format!(
        "the RE-VFS roots of account {cid} do not open under this agent's vault keys"
    ))
}

fn malformed(cid: u64) -> String {
    format!("the RE-VFS roots of account {cid} are malformed")
}

/// Seals `cid`'s roots again under the vault's current key when an older one opened them (the
/// other agent's, adopted at a handover); whether it did. Run with the account's records held.
pub(crate) async fn reseal(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
) -> Result<bool, String> {
    match open(records, keys, cid).await? {
        Some((roots, true)) => save(records, keys, cid, &roots).await.map(|()| true),
        _ => Ok(false),
    }
}

pub(crate) async fn save(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
    roots: &Roots,
) -> Result<(), String> {
    let mut nonce = [0u8; NONCE_LEN];
    getrandom::fill(&mut nonce).map_err(|err| format!("no OS randomness for a nonce: {err}"))?;
    let sealed = seal::seal(&roots.encode(), &keys.current, cid, nonce);
    records.store(cid, sealed).await
}

/// Takes `seed` (the phrase's) as the account's current root, as `how` says.
pub(crate) async fn adopt(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
    seed: &[u8; SEED_LEN],
    how: Adopt,
) -> Result<(), String> {
    if how == Adopt::IfAbsent && load(records, keys, cid).await?.is_some() {
        return Ok(());
    }
    save(records, keys, cid, &Roots::new(seed)).await
}

/// The key of `root` for account `cid` on `domain` (its server, canonicalised).
pub(crate) fn key_of(root: &[u8; SEED_LEN], domain: &str, cid: u64) -> Result<RevfsKey, String> {
    RevfsKey::derive(root, domain, cid).map_err(|err| err.into_string())
}

/// The account's RE-VFS key on `domain`, from its stored current root; [`NO_ROOT`] without one.
pub(crate) async fn establish(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
    domain: &str,
) -> Result<RevfsKey, String> {
    let roots = load(records, keys, cid)
        .await?
        .ok_or_else(|| NO_ROOT.to_string())?;
    key_of(&roots.current, domain, cid)
}

#[cfg(test)]
#[path = "account_tests.rs"]
mod tests;
