//! Where an account's sealed roots are kept: two entries of the account's own byte map, beside
//! `_AGENT_SERVER_HOST` (server_host.rs). They are persisted and deleted with the account, and no
//! `LocalDB*` request can reach them.

use async_trait::async_trait;
use citadel_sdk::prelude::{NodeRemote, PersistenceHandler, Ratchet};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};

const KEY: &str = "_AGENT_REVFS_SEED";
const SELF_PEER_CID: u64 = 0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Entry {
    /// The current root, then the retired ones. An agent up to 0.15.38 reads and writes only this
    /// one, and drops a retired root from it once its own files no longer need it.
    Roots,
    /// Every root the account ever had here, in no order that says anything. Beside the first, so
    /// a root an older agent dropped, put back by a failed update, is found again.
    Every,
    /// Roots no key of this agent opened when others took their place (`account::save`), as they
    /// were sealed: a key that opens them may come back with a browser's vault. In the agent's own
    /// record, so they are never sent with the account.
    Shut,
}

/// The agent's own record, which no session names.
const AGENT: u64 = 0;

impl Entry {
    fn sub_key(self) -> &'static str {
        match self {
            Self::Roots => "roots",
            Self::Every => "every",
            Self::Shut => "shut",
        }
    }

    /// The record and the peer the entry of `cid` is filed under.
    fn at(self, cid: u64) -> (u64, u64) {
        match self {
            Self::Roots | Self::Every => (cid, SELF_PEER_CID),
            Self::Shut => (AGENT, cid),
        }
    }
}

#[async_trait]
pub(crate) trait SeedRecords: Send + Sync {
    async fn load(&self, cid: u64, entry: Entry) -> Result<Option<Vec<u8>>, String>;
    async fn store(&self, cid: u64, entry: Entry, sealed: Vec<u8>) -> Result<(), String>;
}

#[async_trait]
impl<R: Ratchet> SeedRecords for PersistenceHandler<R, R> {
    async fn load(&self, cid: u64, entry: Entry) -> Result<Option<Vec<u8>>, String> {
        let (record, peer) = entry.at(cid);
        self.get_byte_map_value(record, peer, KEY, entry.sub_key())
            .await
            .map_err(|err| err.into_string())
    }

    async fn store(&self, cid: u64, entry: Entry, sealed: Vec<u8>) -> Result<(), String> {
        let (record, peer) = entry.at(cid);
        self.store_byte_map_value(record, peer, KEY, entry.sub_key(), sealed)
            .await
            .map(|_previous| ())
            .map_err(|err| err.into_string())
    }
}

/// The person removed `cid` from this device: what is kept of its roots outside its own record
/// goes too.
pub(crate) async fn forget<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
    cid: u64,
) -> Result<(), String> {
    let (record, peer) = Entry::Shut.at(cid);
    accounts
        .remove_byte_map_value(record, peer, KEY, Entry::Shut.sub_key())
        .await
        .map(|_removed| ())
        .map_err(|err| err.into_string())
}

#[async_trait]
impl<R: Ratchet> SeedRecords for NodeRemote<R> {
    async fn load(&self, cid: u64, entry: Entry) -> Result<Option<Vec<u8>>, String> {
        let accounts = self.account_manager().get_persistence_handler();
        SeedRecords::load(accounts, cid, entry).await
    }

    async fn store(&self, cid: u64, entry: Entry, sealed: Vec<u8>) -> Result<(), String> {
        let accounts = self.account_manager().get_persistence_handler();
        SeedRecords::store(accounts, cid, entry, sealed).await
    }
}

/// Peer, then key, then sub-key: the SDK's `AccountState::byte_map`.
pub(crate) type ByteMap = HashMap<u64, HashMap<String, HashMap<String, Vec<u8>>>>;

/// The entries of an account record in hand, before it is written anywhere: what is stored here
/// goes with the record, in the one write that takes it. It has no `Shut` of its own.
pub(crate) struct InRecord {
    map: Mutex<ByteMap>,
    changed: AtomicBool,
}

impl InRecord {
    pub(crate) fn of(map: ByteMap) -> Self {
        Self {
            map: Mutex::new(map),
            changed: AtomicBool::new(false),
        }
    }

    /// Changes the map itself; `change` says whether it did.
    pub(crate) fn edit<A>(&self, change: impl FnOnce(&mut ByteMap) -> (A, bool)) -> A {
        let (answer, changed) = change(&mut self.map.lock());
        self.changed.fetch_or(changed, Ordering::Relaxed);
        answer
    }

    /// The map, if anything was stored into it.
    pub(crate) fn changed(self) -> Option<ByteMap> {
        self.changed.into_inner().then(|| self.map.into_inner())
    }
}

#[async_trait]
impl SeedRecords for InRecord {
    async fn load(&self, _cid: u64, entry: Entry) -> Result<Option<Vec<u8>>, String> {
        if entry == Entry::Shut {
            return Ok(None);
        }
        let map = self.map.lock();
        let seeds = map.get(&SELF_PEER_CID).and_then(|keys| keys.get(KEY));
        Ok(seeds.and_then(|seeds| seeds.get(entry.sub_key())).cloned())
    }

    async fn store(&self, _cid: u64, entry: Entry, sealed: Vec<u8>) -> Result<(), String> {
        if entry == Entry::Shut {
            return Ok(());
        }
        self.changed.store(true, Ordering::Relaxed);
        let mut map = self.map.lock();
        let seeds = map.entry(SELF_PEER_CID).or_default();
        let seeds = seeds.entry(KEY.to_string()).or_default();
        let _before = seeds.insert(entry.sub_key().to_string(), sealed);
        Ok(())
    }
}
