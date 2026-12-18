//! Who a notice is from, when the event that raised it did not say.
//!
//! The agent's `peer_username_cache` holds only the peers registered while this agent process has
//! had the account signed in: a restart empties it, and a sign-out prunes the account's entries
//! (cid_scoped_state.rs). Every message notice after either was titled "Someone", over a body that
//! showed the text. The name was never lost: the account's own record of its registered peers (the
//! SDK's, persisted with the account) and the conversation's stored record both keep it. They are
//! asked in turn, and the answer is cached so the next notice need not ask again.
//!
//! The order of asking is here and tested on its own (SBIO); the lookups are the agent's.

use super::decide::NoticeSource;
use crate::kernel::conversations::engine::store;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::Ratchet;
use futures::future::BoxFuture;

/// Where a peer's username may be known, cheapest first.
pub(crate) trait PeerNames: Send + Sync {
    /// Heard this run (registration, peer list).
    fn cached(&self, cid: u64, peer: u64) -> Option<String>;
    /// The account's persisted record of the peers it registered with.
    fn registered(&self, cid: u64, peer: u64) -> BoxFuture<'_, Option<String>>;
    /// The stored conversation with `peer`.
    fn stored(&self, cid: u64, peer: u64) -> BoxFuture<'_, Option<String>>;
    /// Keep `name` for the next lookup.
    fn remember(&self, cid: u64, peer: u64, name: &str);
}

fn nonblank(name: Option<String>) -> Option<String> {
    name.filter(|n| !n.trim().is_empty())
}

/// `peer`'s username as `cid` knows it, from the first source that has one; None when none does.
pub(crate) async fn resolve(names: &dyn PeerNames, cid: u64, peer: u64) -> Option<String> {
    if let Some(name) = nonblank(names.cached(cid, peer)) {
        return Some(name);
    }
    let found = match nonblank(names.registered(cid, peer).await) {
        Some(name) => Some(name),
        None => nonblank(names.stored(cid, peer).await),
    };
    if let Some(name) = &found {
        names.remember(cid, peer, name);
    }
    found
}

/// Fills the cache with the name of each of `peers` it lacks, from the account's own records, so a
/// view that reads only the cache (the network view's labels) names them after a restart too.
pub(crate) async fn remember_all(names: &dyn PeerNames, cid: u64, peers: &[u64]) {
    for peer in peers {
        resolve(names, cid, *peer).await;
    }
}

/// `source` with its peer's name filled in where the event did not carry it. A notice still unnamed
/// after that says "Someone" (decide.rs), and that is logged: no record of the name exists anywhere
/// the agent can read.
pub(crate) async fn named(names: &dyn PeerNames, cid: u64, source: NoticeSource) -> NoticeSource {
    if source.peer_username().is_some() {
        return source;
    }
    let peer = source.peer();
    let name = resolve(names, cid, peer).await;
    if name.is_none() {
        warn!(target: "citadel", "[NOTICES] {cid}: no name known for peer {peer}; its notice is titled \"Someone\"");
    }
    source.with_peer_username(name)
}

impl<T: IOInterface + Sync, R: Ratchet> PeerNames for CitadelWorkspaceService<T, R> {
    fn cached(&self, cid: u64, peer: u64) -> Option<String> {
        self.peer_username_cache.read().get(&(cid, peer)).cloned()
    }

    fn registered(&self, cid: u64, peer: u64) -> BoxFuture<'_, Option<String>> {
        Box::pin(async move {
            match self
                .remote()
                .account_manager()
                .find_target_information(cid, peer)
                .await
            {
                Ok(found) => found.and_then(|(_, mutual)| mutual.username),
                Err(e) => {
                    warn!(target: "citadel", "[NOTICES] {cid}: registered peers unreadable for {peer}: {e:?}");
                    None
                }
            }
        })
    }

    fn stored(&self, cid: u64, peer: u64) -> BoxFuture<'_, Option<String>> {
        Box::pin(async move {
            match store(self, cid).load_metadata(peer).await {
                Ok(found) => found.and_then(|m| m.peer_username),
                Err(e) => {
                    warn!(target: "citadel", "[NOTICES] {cid}: conversation with {peer} unreadable: {e}");
                    None
                }
            }
        })
    }

    fn remember(&self, cid: u64, peer: u64, name: &str) {
        self.peer_username_cache
            .write()
            .insert((cid, peer), name.to_string());
    }
}

#[cfg(test)]
#[path = "names_tests.rs"]
mod tests;
