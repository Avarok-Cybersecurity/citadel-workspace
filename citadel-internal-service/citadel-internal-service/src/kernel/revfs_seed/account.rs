//! Each account's RE-VFS roots, kept sealed in the account's own record (records.rs). The current
//! root is the seed the account's recovery phrase encodes: stored when the registration issued
//! the phrase, or when the phrase recovered the account on this device. Nothing here draws one: an
//! account with no stored root has no RE-VFS key. No root is ever dropped while the account is
//! here. A root never leaves the agent but in one way: sealed in a pairing grant to a new device
//! of the same account, after the person confirmed the pairing's code on both devices
//! (kernel/pairing). Only the key derived from it reaches the SDK, and neither is logged.

use super::keyring::VaultKeys;
pub(crate) use super::putting::{adopt, put_first, Adopt};
pub(crate) use super::records::{Entry, SeedRecords};
use super::roots::Roots;
use super::seal::{self, SeedSealError, NONCE_LEN, SEED_LEN};
use super::set_aside;
use citadel_sdk::prelude::RevfsKey;

/// Why an account has no RE-VFS key on this device: none of its roots was ever stored here.
pub(crate) const NO_ROOT: &str = "This device holds no recovery-phrase root for the account, so \
     its files cannot be opened here: recover the account on this device with its recovery phrase";

/// What one entry of the account's record holds.
enum Found {
    Nothing,
    /// No key of this vault opens it: the other agent's.
    Shut,
    /// `older`: a key other than the vault's current one opened it.
    Open {
        roots: Roots,
        older: bool,
    },
}

async fn find(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
    entry: Entry,
) -> Result<Found, String> {
    match records.load(cid, entry).await? {
        Some(sealed) => open_one(&sealed, keys, cid),
        None => Ok(Found::Nothing),
    }
}

fn open_one(sealed: &[u8], keys: &VaultKeys, cid: u64) -> Result<Found, String> {
    let malformed = || format!("the RE-VFS roots of account {cid} are malformed");
    for (at, key) in keys.all().enumerate() {
        match seal::open(sealed, key, cid) {
            Ok(plain) => {
                let roots = Roots::decode(&plain).ok_or_else(malformed)?;
                let older = at > 0;
                return Ok(Found::Open { roots, older });
            }
            Err(SeedSealError::DoesNotOpen) => {}
            Err(SeedSealError::Malformed) => return Err(malformed()),
        }
    }
    Ok(Found::Shut)
}

/// The account's roots, both entries together, and whether they are to be written again: sealed
/// under an older key, or not all of them in the second entry yet.
async fn open(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
) -> Result<Option<(Roots, bool)>, String> {
    let (mut roots, older) = match find(records, keys, cid, Entry::Roots).await? {
        Found::Nothing => return Ok(None),
        Found::Open { roots, older } => (roots, older),
        Found::Shut => {
            return Err(format!(
                "the RE-VFS roots of account {cid} do not open under this agent's vault keys"
            ))
        }
    };
    let again = match find(records, keys, cid, Entry::Every).await? {
        Found::Open {
            roots: every,
            older: every_older,
        } => {
            let lacking = roots.all().any(|root| !every.holds(root));
            let dropped = every.all().any(|root| !roots.holds(root));
            roots.add(&every);
            older || every_older || lacking || dropped
        }
        Found::Nothing => true,
        // Set aside, and written again without what does not open.
        Found::Shut => true,
    };
    Ok(Some((roots, again)))
}

pub(crate) async fn load(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
) -> Result<Option<Roots>, String> {
    Ok(open(records, keys, cid).await?.map(|(roots, _again)| roots))
}

/// The roots any key of this vault opens, from every entry; `None` when none does.
pub(crate) async fn openable(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
) -> Result<Option<Roots>, String> {
    let mut found = vec![
        find(records, keys, cid, Entry::Roots).await?,
        find(records, keys, cid, Entry::Every).await?,
    ];
    for sealed in set_aside::all(records, cid).await? {
        found.push(open_one(&sealed, keys, cid)?);
    }
    let mut open: Option<Roots> = None;
    for one in found {
        if let Found::Open { roots, .. } = one {
            match open.as_mut() {
                Some(held) => held.add(&roots),
                None => open = Some(roots),
            }
        }
    }
    Ok(open)
}

/// Whether a key of this vault opens `cid`'s roots; `false` without any, or for the other
/// agent's.
pub(crate) async fn opens(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
) -> Result<bool, String> {
    let found = find(records, keys, cid, Entry::Roots).await?;
    Ok(matches!(found, Found::Open { .. }))
}

/// Writes `cid`'s roots again when they are sealed under an older key of the vault (the other
/// agent's, adopted at a handover, or one a renewal replaced) or are not all in both entries;
/// whether it did. Run with the account's records held.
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

/// `Ok` when every entry `cid` has opens under `keys`; an account with no roots has none.
pub(crate) async fn sealed_only_under(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
) -> Result<(), String> {
    for entry in [Entry::Roots, Entry::Every] {
        if let Found::Shut = find(records, keys, cid, entry).await? {
            return Err(format!(
                "the RE-VFS roots of account {cid} are not sealed under this agent's current key"
            ));
        }
    }
    Ok(())
}

/// The second entry first: stopped in between, no root is in neither. What does not open is set
/// aside before it is written over.
pub(crate) async fn save(
    records: &dyn SeedRecords,
    keys: &VaultKeys,
    cid: u64,
    roots: &Roots,
) -> Result<(), String> {
    let mut every = roots.clone();
    for entry in [Entry::Roots, Entry::Every] {
        match find(records, keys, cid, entry).await? {
            Found::Open { roots: held, .. } => every.add(&held),
            Found::Nothing => {}
            Found::Shut => {
                if let Some(sealed) = records.load(cid, entry).await? {
                    set_aside::add(records, cid, sealed).await?;
                }
            }
        }
    }
    records
        .store(cid, Entry::Every, sealed(&every, keys, cid)?)
        .await?;
    records
        .store(cid, Entry::Roots, sealed(roots, keys, cid)?)
        .await
}

fn sealed(roots: &Roots, keys: &VaultKeys, cid: u64) -> Result<Vec<u8>, String> {
    let mut nonce = [0u8; NONCE_LEN];
    getrandom::fill(&mut nonce).map_err(|err| format!("no OS randomness for a nonce: {err}"))?;
    Ok(seal::seal(&roots.encode(), &keys.current, cid, nonce))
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
pub(super) mod tests;
