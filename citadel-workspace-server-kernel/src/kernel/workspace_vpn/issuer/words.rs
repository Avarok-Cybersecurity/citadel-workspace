//! The word on each account that asked to be confirmed to a computer (07 §7.10), read from this
//! server's own roles and rooms as they are now.

use super::reads::holds_use_vpn;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::command_processor::members_visibility::may_see_roster;
use crate::kernel::workspace_vpn::confirm::ToTell;
use citadel_logging::warn;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::{ServerSays, Word};
use std::collections::{BTreeMap, HashSet};

/// What the computer of `tell` is told. An account whose permission cannot be read is left out:
/// the computer goes on by the last word it has, for as long as that is good.
pub(super) async fn words<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    tell: ToTell,
) -> ServerSays {
    let mut confirmed = BTreeMap::new();
    let in_rooms = match tell.asked.is_empty() {
        true => HashSet::new(),
        false => named_in(kernel, &tell).await,
    };
    for (cid, user_id) in tell.asked {
        let word = match user_id {
            None => Word::Withdrawn,
            Some(user_id) => match holds_use_vpn(kernel, &user_id).await {
                Ok(true) => Word::Yes {
                    in_rooms: in_rooms.contains(&user_id),
                },
                Ok(false) => Word::No,
                Err(err) => {
                    warn!(target: "citadel", "[WorkspaceVpn] a member's UseVpn is unreadable, so nothing is said of it: {err}");
                    continue;
                }
            },
        };
        let _ = confirmed.insert(cid, word);
    }
    ServerSays {
        heard: tell.heard,
        confirmed,
    }
}

/// The people named in the rooms and offices the computer is offered to, or in one that holds
/// them. Everybody in the workspace is in all of its rooms, so being in the workspace does not
/// count here: that is the offer to the whole workspace. A room whose members the computer's own
/// account may not see counts nobody, or its offers would tell who is in there.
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
        named.extend(levels.flat_map(|node| node.members.iter().cloned()));
    }
    named
}
