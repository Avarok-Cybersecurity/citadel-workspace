//! The rules of a carried contact's entry, apart from what they are applied to
//! (reconnect/carried.rs).

use std::collections::HashMap;
use std::sync::Arc;

/// Whether the SDK may carry `cid`'s link with a peer: it resumes by proof. Whether it did is
/// read once the session's link is up again (`outcome`), so nothing rests on the SDK having
/// parked the link before the agent hears of the drop.
pub(crate) fn carried_by_the_sdk(
    paths: &Arc<crate::kernel::peer_paths::PeerPaths>,
    cid: u64,
) -> impl Fn(u64) -> bool {
    let paths = paths.clone();
    move |peer_cid| {
        paths
            .cell(cid, peer_cid)
            .is_some_and(|cell| cell.resumes_by_proof())
    }
}

/// Moves the peers `is_carried` names from `peers` to `carried`.
pub(crate) fn set_aside<V>(
    peers: &mut HashMap<u64, V>,
    carried: &mut HashMap<u64, V>,
    is_carried: impl Fn(u64) -> bool,
) {
    let moved: Vec<u64> = peers
        .keys()
        .copied()
        .filter(|peer_cid| is_carried(*peer_cid))
        .collect();
    for peer_cid in moved {
        if let Some(entry) = peers.remove(&peer_cid) {
            let _ = carried.insert(peer_cid, entry);
        }
    }
}

/// What became of a carried contact.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Carried {
    /// Its link resumed and it is listed again.
    Listed,
    /// Its link ended, and the windows and the supervisor were told.
    Ended,
    /// Its link is still parked.
    Parked,
    /// The session holds no carried entry for it.
    Absent,
}

/// Puts a set-aside entry back among the session's peers, unless a newer connection is there.
pub(crate) fn list_again<V>(
    peers: &mut HashMap<u64, V>,
    carried: &mut HashMap<u64, V>,
    peer_cid: u64,
) -> bool {
    match carried.remove(&peer_cid) {
        Some(entry) => {
            let _ = peers.entry(peer_cid).or_insert(entry);
            true
        }
        None => false,
    }
}

/// What a carried contact's link has come to. While the session's link is not up, or the link
/// is parked, or the SDK cannot be asked, nothing is known: the SDK may still resume it. With
/// the session's link up and the link not parked, the SDK holds it (resumed) or does not (ended).
///
/// The SDK shows no id of the link it holds, so "holds a link with this contact" is taken as
/// "holds this one". A link that replaced it cannot be met here: the SDK reports the carried
/// link's end before a new one can be agreed, and that report takes the entry (peer_ended.rs).
pub(crate) fn outcome(
    link_up: bool,
    parked: bool,
    held_by_sdk: impl FnOnce() -> Option<bool>,
) -> Carried {
    if !link_up || parked {
        return Carried::Parked;
    }
    match held_by_sdk() {
        None => Carried::Parked,
        Some(true) => Carried::Listed,
        Some(false) => Carried::Ended,
    }
}

#[cfg(test)]
#[path = "carried_tests.rs"]
mod tests;
