//! Who is admitted to a group, decided by the server.
//!
//! An account waiting to enter a group was either invited by its owner or asked to join. The
//! invited account answers for itself; a request is the owner's to answer. Which of the two an
//! entry is (it may be both) is recorded with it and kept across a restart.
//!
//! An entry written before that was recorded is neither: the owner may accept it, the waiting
//! account may not. Inviting the account again settles it.
//!
//! Every decision is made in the registry's write lock with the change it permits, for the
//! account the session authenticated, never for one a message names.

use crate::proto::peer::group_cgka::key_package_names;
use crate::proto::peer::message_group::{MessageGroup, MessageGroupPeer};
use crate::proto::peer::peer_layer::CitadelNodePeerLayer;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::{GroupType, MessageGroupKey};
use serde::{Deserialize, Serialize};
use std::collections::hash_map::Entry;

/// Requests one group keeps waiting for its owner. Anyone may ask to join any group, and each
/// request is stored, so the list is bounded; an invitation is the owner's and is not counted.
pub const MAX_REQUESTS_PER_GROUP: usize = 256;
/// Groups one account may have a request waiting in, for the same reason. As many as it may own.
pub const MAX_REQUESTS_PER_ACCOUNT: usize = 256;

/// The server's answer to a request to join.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Asked {
    NoSuchGroup,
    /// A Public group: the asker is a member now.
    Member,
    /// The owner is asked.
    Waiting,
    /// The group, or the asker, has as many requests waiting as are kept.
    TooMany,
}

/// How an account came to be waiting to enter a group.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pending {
    pub invited: bool,
    pub requested: bool,
}

impl Pending {
    pub const INVITED: Self = Self {
        invited: true,
        requested: false,
    };
    pub const REQUESTED: Self = Self {
        invited: false,
        requested: true,
    };
    /// Recorded by a server that did not say which.
    pub const UNRECORDED: Self = Self {
        invited: false,
        requested: false,
    };

    fn and(self, other: Self) -> Self {
        Self {
            invited: self.invited || other.invited,
            requested: self.requested || other.requested,
        }
    }

    /// Whether `asker` may turn `target`'s entry into a membership of a group `owner` owns.
    fn admits(self, asker: u64, target: u64, owner: u64) -> bool {
        if asker == target {
            self.invited
        } else {
            asker == owner && self != Self::INVITED
        }
    }
}

fn wait(group: &mut MessageGroup, cid: u64, how: Pending) {
    match group.pending_peers.entry(cid) {
        Entry::Occupied(mut held) => {
            let both = held.get().and(how);
            let _ = held.insert(both);
        }
        Entry::Vacant(free) => {
            let _ = free.insert(how);
        }
    }
}

fn requested(group: &MessageGroup, cid: u64) -> bool {
    group
        .pending_peers
        .get(&cid)
        .is_some_and(|how| how.requested)
}

impl<R: Ratchet> CitadelNodePeerLayer<R> {
    /// Records that `key`'s owner invited `peers`.
    pub async fn invite_to_group(&self, key: MessageGroupKey, peers: Vec<u64>) {
        let mut this = self.inner.write().await;
        let Some(group) = this.group_mut(key) else {
            log::warn!(target: "citadel", "Unable to locate {key:?}. Peers will not be able to accept");
            return;
        };
        for cid in peers {
            wait(group, cid, Pending::INVITED);
        }
        this.persist_group_or_log(key).await;
    }

    /// `asker` asks to join `key`.
    pub async fn request_join(&self, asker: u64, key: MessageGroupKey) -> Asked {
        let mut this = self.inner.write().await;
        let requests_of_asker = this
            .message_groups
            .values()
            .flat_map(|groups| groups.values())
            .filter(|group| requested(group, asker))
            .count();
        let Some(group) = this.group_mut(key) else {
            return Asked::NoSuchGroup;
        };
        let answer = if group.options.group_type == GroupType::Public {
            let _ = group.pending_peers.remove(&asker);
            let _ = group
                .concurrent_peers
                .insert(asker, MessageGroupPeer { peer_cid: asker });
            Asked::Member
        } else if requested(group, asker) {
            return Asked::Waiting;
        } else {
            let held = group.pending_peers.values();
            if held.filter(|how| how.requested).count() >= MAX_REQUESTS_PER_GROUP
                || requests_of_asker >= MAX_REQUESTS_PER_ACCOUNT
            {
                log::warn!(target: "citadel", "Not keeping {asker}'s request to join {key:?}: too many are waiting");
                return Asked::TooMany;
            }
            wait(group, asker, Pending::REQUESTED);
            Asked::Waiting
        };
        this.persist_group_or_log(key).await;
        answer
    }

    /// `cid`'s account is gone: it waits to enter no group.
    pub(super) async fn forget_pending(&self, cid: u64) {
        let mut this = self.inner.write().await;
        let mut waited_in = Vec::new();
        for (creator, groups) in this.message_groups.iter_mut() {
            for (mgid, group) in groups.iter_mut() {
                if group.pending_peers.remove(&cid).is_some() {
                    waited_in.push(MessageGroupKey {
                        cid: *creator,
                        mgid: *mgid,
                    });
                }
            }
        }
        for key in waited_in {
            this.persist_group_or_log(key).await;
        }
    }

    /// `asker` accepts `target` into `key`. Whether `target` entered it.
    pub async fn accept_into_group(&self, key: MessageGroupKey, asker: u64, target: u64) -> bool {
        let mut this = self.inner.write().await;
        let Some(group) = this.group_mut(key) else {
            return false;
        };
        let how = group.pending_peers.get(&target).copied();
        if !how.is_some_and(|how| how.admits(asker, target, group.owner)) {
            log::warn!(target: "citadel", "Not accepting {target} into {key:?} for {asker}: it waits as {how:?}");
            return false;
        }
        let _ = group.pending_peers.remove(&target);
        let _ = group
            .concurrent_peers
            .insert(target, MessageGroupPeer { peer_cid: target });
        this.persist_group_or_log(key).await;
        log::info!(target: "citadel", "{asker} accepted {target} into {key:?}");
        true
    }

    /// `asker` declines `target`'s entry to `key`: the owner for anyone, an account for itself.
    /// Whether an entry was taken out.
    pub async fn decline_from_group(&self, key: MessageGroupKey, asker: u64, target: u64) -> bool {
        let mut this = self.inner.write().await;
        let Some(group) = this.group_mut(key) else {
            return false;
        };
        if asker != target && asker != group.owner {
            log::warn!(target: "citadel", "Not declining {target}'s entry to {key:?} for {asker}: it is not the owner");
            return false;
        }
        let removed = group.pending_peers.remove(&target).is_some();
        if removed {
            this.persist_group_or_log(key).await;
        }
        removed
    }

    /// Who `sender`'s KeyPackage for `key` goes to: the group's owner, if `sender` is a member and
    /// both the message (`joiner`) and the KeyPackage in it (`payload`) name it.
    pub async fn key_package_recipient(
        &self,
        key: MessageGroupKey,
        sender: u64,
        (joiner, payload): (u64, &[u8]),
    ) -> Option<u64> {
        let named = key_package_names(payload);
        #[cfg(feature = "localhost-testing")]
        let named = match crate::test_hooks::group_join::relays_unread() {
            true => Some(sender),
            false => named,
        };
        if sender != joiner || named != Some(sender) {
            return None;
        }
        let this = self.inner.read().await;
        let group = this.message_groups.get(&key.cid)?.get(&key.mgid)?;
        group
            .concurrent_peers
            .contains_key(&sender)
            .then_some(group.owner)
    }
}

#[cfg(test)]
#[path = "group_admission_bounds_tests.rs"]
mod bounds_tests;
#[cfg(test)]
#[path = "group_admission_tests.rs"]
mod tests;
