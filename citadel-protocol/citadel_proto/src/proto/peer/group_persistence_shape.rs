//! The bytes a [`PersistedGroup`] is stored as.
//!
//! A group row is `(options, members, pending, relay, tree, owner)`: the options' three
//! original fields first, and the relay options (`ephemeral`, `limits`, `retention`) after
//! `pending`. bincode has no field names, so the order is the format. How each pending account
//! came to be waiting follows the row, one entry per pending account in the same order: a
//! server from before that was recorded reads the row and leaves the rest, and a row it wrote
//! reads here with every entry unrecorded. Every other field is required: a row without its
//! relay options, or with caps that fail validation, is refused rather than read with defaults.

use crate::proto::peer::group_admission::Pending;
use crate::proto::peer::group_persistence::PersistedGroup;
use citadel_types::proto::{
    GroupHierarchyMode, GroupMessageLimits, GroupType, MessageGroupOptions,
};
use citadel_user::misc::AccountError;
use citadel_user::serialization::SyncIO;
use serde::{Deserialize, Serialize};

/// A group row.
#[derive(Serialize, Deserialize)]
pub(crate) struct StoredGroup {
    options: StoredOptions,
    members: Vec<u64>,
    pending: Vec<u64>,
    relay: StoredRelayOptions,
    tree: u64,
    owner: u64,
}

/// A group row and what follows it.
#[derive(Serialize, Deserialize)]
struct StoredGroupAndPending {
    group: StoredGroup,
    how: Vec<Pending>,
}

/// The bytes `group` is stored as.
pub(crate) fn encode(group: PersistedGroup) -> Result<Vec<u8>, AccountError> {
    let how = group.pending.iter().map(|(_, how)| *how).collect();
    let group = group.into();
    StoredGroupAndPending { group, how }.serialize_to_vector()
}

/// The group stored as `bytes`, by this server or an earlier one.
pub(crate) fn decode(bytes: &[u8]) -> Result<PersistedGroup, AccountError> {
    let mut group: PersistedGroup = StoredGroup::deserialize_from_vector(bytes)?.into();
    // One entry per pending account, or none of them says whose it is.
    let recorded = StoredGroupAndPending::deserialize_from_vector(bytes)
        .ok()
        .filter(|row| row.how.len() == group.pending.len());
    if let Some(StoredGroupAndPending { how, .. }) = recorded {
        for ((_, held), how) in group.pending.iter_mut().zip(how) {
            *held = how;
        }
    }
    Ok(group)
}

/// The option fields a row has always held, in their original order.
#[derive(Serialize, Deserialize)]
struct StoredOptions {
    group_type: GroupType,
    id: u128,
    hierarchy: GroupHierarchyMode,
}

/// The option fields that follow `pending`.
#[derive(Serialize, Deserialize)]
struct StoredRelayOptions {
    ephemeral: bool,
    limits: Option<GroupMessageLimits>,
    retention: Option<std::time::Duration>,
}

impl From<PersistedGroup> for StoredGroup {
    fn from(group: PersistedGroup) -> Self {
        let MessageGroupOptions {
            group_type,
            id,
            hierarchy,
            ephemeral,
            limits,
            retention,
            replay: _,
        } = group.options;
        Self {
            options: StoredOptions {
                group_type,
                id,
                hierarchy,
            },
            members: group.members,
            pending: group.pending.into_iter().map(|(cid, _)| cid).collect(),
            tree: group.tree,
            owner: group.owner,
            relay: StoredRelayOptions {
                ephemeral,
                limits,
                retention,
            },
        }
    }
}

impl From<StoredGroup> for PersistedGroup {
    fn from(row: StoredGroup) -> Self {
        Self {
            options: MessageGroupOptions {
                group_type: row.options.group_type,
                id: row.options.id,
                hierarchy: row.options.hierarchy,
                ephemeral: row.relay.ephemeral,
                limits: row.relay.limits,
                retention: row.relay.retention,
                // A group's replay state is its log's (`group_log`), never the row's.
                replay: None,
            },
            members: row.members,
            pending: row
                .pending
                .into_iter()
                .map(|cid| (cid, Pending::UNRECORDED))
                .collect(),
            tree: row.tree,
            owner: row.owner,
        }
    }
}

#[cfg(test)]
#[path = "group_persistence_shape_tests.rs"]
mod tests;
