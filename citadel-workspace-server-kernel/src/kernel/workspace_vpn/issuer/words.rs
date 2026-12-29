//! The word on each account that asked to be confirmed to a computer (07 §7.10), read from this
//! server's own roles and rooms as they are now.

use super::reads::{belongs, holds_use_vpn};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::command_processor::members_visibility::{is_listed, may_see_roster};
use crate::kernel::workspace_vpn::confirm::ToTell;
use citadel_logging::warn;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_sdk::vpn::citadel_vpn::{ServerSays, Word, MAX_CONFIRMED};
use citadel_types::user::username_to_cid;
use std::collections::{BTreeMap, BTreeSet, HashSet};

/// What the computer of `tell` is told. An account whose permission cannot be read is left out:
/// the computer goes on by the last word it has, for as long as that is good. A computer whose own
/// account does not belong to the workspace is confirmed nobody.
pub(super) async fn words<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    tell: ToTell,
) -> ServerSays {
    let mut confirmed = BTreeMap::new();
    let in_rooms = named_in(kernel, &tell).await;
    let entitled = entitled(&in_rooms, &tell.computer);
    for (cid, user_id) in tell.asked {
        let word = match user_id {
            None => Word::Withdrawn,
            Some(user_id) => match may_use(kernel, &user_id, &tell.computer).await {
                Ok(true) => Word::Yes {
                    in_rooms: in_rooms.contains(&user_id),
                },
                Ok(false) => Word::No,
                Err(err) => {
                    warn!(target: "citadel", "[WorkspaceVpn] a member's UseVpn or a computer's standing is unreadable, so nothing is said of it: {err}");
                    continue;
                }
            },
        };
        let _ = confirmed.insert(cid, word);
    }
    ServerSays {
        heard: tell.heard,
        confirmed,
        entitled,
    }
}

/// Whether member `user_id` holds `UseVpn` and `computer`'s account belongs to the workspace.
async fn may_use<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
    computer: &str,
) -> Result<bool, NetworkError> {
    Ok(holds_use_vpn(kernel, user_id).await? && belongs(kernel, computer).await?)
}

/// The accounts of `people` but the computer's own `computer`, the first [`MAX_CONFIRMED`].
fn entitled(people: &HashSet<String>, computer: &str) -> BTreeSet<u64> {
    let others = people.iter().filter(|user_id| *user_id != computer);
    let all: BTreeSet<u64> = others.map(|user_id| username_to_cid(user_id)).collect();
    if all.len() > MAX_CONFIRMED {
        warn!(target: "citadel", "[WorkspaceVpn] an exit is offered in rooms of {} people; {MAX_CONFIRMED} of them are told", all.len());
    }
    all.into_iter().take(MAX_CONFIRMED).collect()
}

/// The people a member list shows the computer's account as named in the rooms and offices the
/// computer is offered to, or in one that holds them. Everybody in the workspace is in all of its
/// rooms, so being in the workspace does not count here: that is the offer to the whole workspace.
/// A room whose members the computer's own account may not see counts nobody, or its offers would
/// tell who is in there, and one the list leaves out does not count either.
async fn named_in<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    tell: &ToTell,
) -> HashSet<String> {
    let mut named = HashSet::new();
    if tell.offered_in.is_empty() {
        return named;
    }
    let store = &kernel.domain_operations.backend_tx_manager;
    let nodes = match store.get_all_nodes_shared().await {
        Ok(nodes) => nodes,
        Err(err) => {
            warn!(target: "citadel", "[WorkspaceVpn] the rooms are unreadable, so nobody is in one: {err}");
            return named;
        }
    };
    for room in &tell.offered_in {
        if !nodes.contains_key(room) || !may_see_roster(kernel, &tell.computer, &nodes, room).await
        {
            continue;
        }
        let path =
            crate::handlers::domain::tree_validator::TreeValidator::get_path_to_root(&nodes, room);
        let levels = path.iter().filter_map(|level| nodes.get(level));
        for user_id in levels.flat_map(|node| &node.members) {
            if !named.contains(user_id) && is_listed(kernel, user_id, room).await {
                let _ = named.insert(user_id.clone());
            }
        }
    }
    named
}
