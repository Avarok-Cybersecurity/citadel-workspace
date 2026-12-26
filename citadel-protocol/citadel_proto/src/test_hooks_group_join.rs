//! A client that joins a group as it likes: it goes on as if the server had accepted it, and
//! publishes its KeyPackage under names a test chooses. No node does either.

use super::lock;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

static CARRIES_ON: OnceLock<Mutex<HashSet<u64>>> = OnceLock::new();
static NAMES: OnceLock<Mutex<HashMap<u64, KeyPackageNames>>> = OnceLock::new();
static UNREAD: AtomicBool = AtomicBool::new(false);
static HANDED: OnceLock<Mutex<HashMap<u64, Vec<u64>>>> = OnceLock::new();

/// The accounts a client names in the KeyPackages it publishes.
#[derive(Debug, Clone, Copy)]
pub struct KeyPackageNames {
    /// In the message the server relays.
    pub message: u64,
    /// In the KeyPackage, which the owner's tree files the leaf under.
    pub leaf: u64,
}

/// `session_cid` takes every answer to an acceptance as a success from now on.
pub fn takes_any_answer_as_accepted(session_cid: u64) {
    let _ = lock(&CARRIES_ON, HashSet::new).insert(session_cid);
}

/// `session_cid` publishes its KeyPackages under `names` from now on.
pub fn publishes_key_packages_as(session_cid: u64, names: KeyPackageNames) {
    let _ = lock(&NAMES, HashMap::new).insert(session_cid, names);
}

/// Every server of this process relays a member's KeyPackage without reading whom it names, so
/// that a test sees what the owner does with it.
pub fn relay_key_packages_unread() {
    UNREAD.store(true, Ordering::SeqCst);
}

pub(crate) fn relays_unread() -> bool {
    UNREAD.load(Ordering::SeqCst)
}

/// The accounts named by the messages in which `owner` was handed a KeyPackage, in order.
pub fn key_packages_handed_to(owner: u64) -> Vec<u64> {
    let handed = lock(&HANDED, HashMap::new);
    handed.get(&owner).cloned().unwrap_or_default()
}

pub(crate) fn carries_on(session_cid: u64) -> bool {
    lock(&CARRIES_ON, HashSet::new).contains(&session_cid)
}

pub(crate) fn names_of(joiner_cid: u64) -> KeyPackageNames {
    let own = KeyPackageNames {
        message: joiner_cid,
        leaf: joiner_cid,
    };
    let set = lock(&NAMES, HashMap::new).get(&joiner_cid).copied();
    set.unwrap_or(own)
}

pub(crate) fn key_package_handed(owner: Option<u64>, joiner_cid: u64) {
    if let Some(owner) = owner {
        let mut handed = lock(&HANDED, HashMap::new);
        handed.entry(owner).or_default().push(joiner_cid);
    }
}
