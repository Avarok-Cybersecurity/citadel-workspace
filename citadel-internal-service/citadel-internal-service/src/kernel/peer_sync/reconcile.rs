//! The local peer list brought to the server's, without losing what changed here while the server
//! was being asked. Pure.
//!
//! `before` is the local list as the question went out, `server` the server's answer, `now` the
//! local list as the answer came back. A registration this agent completed meanwhile is in `now`
//! and not in `before`; the server may have answered before it counted it, so it stands. A removal
//! made meanwhile is in `before` and not in `now`; the server may still list it, so it stands too.

use citadel_sdk::prelude::MutualPeer;

#[derive(Debug, PartialEq)]
pub(crate) struct Reconciled {
    /// What the local list is to hold.
    pub list: Vec<MutualPeer>,
    /// Peers the local list lacked and the server lists: each one a peer this copy had lost.
    pub restored: Vec<u64>,
    /// Peers the local list held and the server no longer lists.
    pub removed: Vec<u64>,
}

impl Reconciled {
    pub(crate) fn changed(&self) -> bool {
        !self.restored.is_empty() || !self.removed.is_empty()
    }

    pub(crate) fn holds(&self, cid: u64) -> bool {
        holds(&self.list, cid)
    }
}

fn holds(list: &[MutualPeer], cid: u64) -> bool {
    list.iter().any(|peer| peer.cid == cid)
}

pub(crate) fn reconcile(
    before: &[MutualPeer],
    server: &[MutualPeer],
    now: &[MutualPeer],
) -> Reconciled {
    let removed_meanwhile = |cid| holds(before, cid) && !holds(now, cid);
    let mut list: Vec<MutualPeer> = server
        .iter()
        .filter(|peer| !removed_meanwhile(peer.cid))
        .cloned()
        .collect();
    for peer in now {
        if !holds(before, peer.cid) && !holds(&list, peer.cid) {
            list.push(peer.clone());
        }
    }
    let restored = list
        .iter()
        .filter(|peer| !holds(now, peer.cid))
        .map(|peer| peer.cid)
        .collect();
    let removed = now
        .iter()
        .filter(|peer| !holds(&list, peer.cid))
        .map(|peer| peer.cid)
        .collect();
    Reconciled {
        list,
        restored,
        removed,
    }
}

#[cfg(test)]
#[path = "reconcile_tests.rs"]
mod tests;
