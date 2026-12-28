//! When the browser's standby may let its RE-VFS vault go. It signs in with the file keys the
//! installed agent hands over (`FileKeys`), so a vault that opens no root the installed agent
//! lacks is no longer needed. The vault goes whole or stays whole. Pure: the standby reads its
//! store, asks here, and writes.

use crate::kernel::revfs_seed::FileKey;
use std::collections::BTreeSet;

/// The mirror that has just been taken in.
#[derive(Debug, Clone)]
pub(crate) struct Copy {
    /// It carries the installed agent's own lease, and this browser follows it.
    pub from_the_writer: bool,
    /// Every record in it was written.
    pub complete: bool,
    /// The accounts it carries.
    pub accounts: BTreeSet<u64>,
}

/// An account's roots as the browser's store holds them.
#[derive(Debug, Clone)]
pub(crate) enum HeldRoots {
    /// Read, and none of them opens here, or it has none: the vault does nothing for it.
    NoneOpen,
    /// The file key of each root the vault opens.
    Open(Vec<FileKey>),
    /// They could not be read or compared, and why.
    Unknown(String),
}

#[derive(Debug, Clone)]
pub(crate) struct HeldAccount {
    pub cid: u64,
    pub roots: HeldRoots,
    /// The file keys handed over for it, as read back from the store.
    pub handed: Vec<FileKey>,
}

/// Whether the installed agent holds the root of every one of `keys`: the whole key it handed
/// over is the same, and it said that it holds that key's root.
pub(crate) fn all_held_there(keys: &[FileKey], handed: &[FileKey]) -> bool {
    keys.iter()
        .all(|key| handed.iter().any(|one| one.root_held && one.is(key)))
}

/// Why the vault stays: each account in the way, or none for the copy itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Stays {
    Copy(&'static str),
    Accounts(Vec<(u64, String)>),
}

pub(crate) fn may_drop(copy: &Copy, held: &[HeldAccount]) -> Result<(), Stays> {
    if !copy.from_the_writer {
        return Err(Stays::Copy("it is not the installed agent's copy"));
    }
    if !copy.complete {
        return Err(Stays::Copy("not every record of the copy was written"));
    }
    let in_the_way: Vec<(u64, String)> = held
        .iter()
        .filter_map(|account| Some((account.cid, in_the_way(copy, account)?)))
        .collect();
    match in_the_way.is_empty() {
        true => Ok(()),
        false => Err(Stays::Accounts(in_the_way)),
    }
}

fn in_the_way(copy: &Copy, account: &HeldAccount) -> Option<String> {
    let why = match &account.roots {
        HeldRoots::NoneOpen => return None,
        HeldRoots::Unknown(why) => why.as_str(),
        HeldRoots::Open(_) if !copy.accounts.contains(&account.cid) => {
            "the installed agent's copy does not have it"
        }
        HeldRoots::Open(keys) if !all_held_there(keys, &account.handed) => {
            "the installed agent has not shown that it holds every recovery root this browser has"
        }
        HeldRoots::Open(_) => return None,
    };
    Some(why.to_string())
}

#[cfg(test)]
#[path = "vault_drop_tests.rs"]
mod tests;
