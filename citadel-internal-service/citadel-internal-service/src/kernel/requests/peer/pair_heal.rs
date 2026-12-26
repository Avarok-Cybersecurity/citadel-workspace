//! The pair a dial needs. The SDK's `find_target` reads only the agent's local peer list; when
//! that lacks the peer, the list is brought to the server's (`peer_sync`) before the dial goes on
//! or says the registration is gone.

use crate::kernel::peer_sync::{sync_mutuals, Reconciled, SyncCause};
use citadel_sdk::prelude::{NodeRemote, Ratchet};

/// The lead of the failure for a peer the server does not list as registered with this account:
/// the pair must be added again, and redialling cannot help.
pub(crate) const REGISTRATION_MISSING: &str = "Registration missing with peer";

/// What a dial does about its pair.
#[derive(Debug, PartialEq)]
pub(crate) enum PairPlan {
    /// The local list has the peer, or has it again: dial.
    Dial,
    /// The server does not list the peer: the registration is gone.
    Missing,
}

/// Pure: whether the local list held `peer_cid`, and, where it did not, what the sync made of it.
/// A sync that failed kept the list as it was; the dial goes on and says what it finds.
pub(crate) fn plan(
    local_has: bool,
    peer_cid: u64,
    synced: Option<&Result<Reconciled, String>>,
) -> PairPlan {
    match (local_has, synced) {
        (false, Some(Ok(synced))) if !synced.holds(peer_cid) => PairPlan::Missing,
        _ => PairPlan::Dial,
    }
}

/// `Err` carries the failure a dial answers when the registration is gone.
pub(crate) async fn ensure_pair<R: Ratchet>(
    remote: &NodeRemote<R>,
    cid: u64,
    peer_cid: u64,
    windows: Option<crate::kernel::session_route::SessionRoute>,
) -> Result<(), String> {
    match pair(remote, cid, peer_cid, windows).await? {
        PairPlan::Dial => Ok(()),
        PairPlan::Missing => Err(format!("{REGISTRATION_MISSING} {peer_cid}")),
    }
}

/// Whether the account is registered with the peer, its list brought to the server's where it
/// lacks the peer. `Err` when the local list cannot be read.
pub(crate) async fn pair<R: Ratchet>(
    remote: &NodeRemote<R>,
    cid: u64,
    peer_cid: u64,
    windows: Option<crate::kernel::session_route::SessionRoute>,
) -> Result<PairPlan, String> {
    let local_has = remote
        .account_manager()
        .find_target_information(cid, peer_cid)
        .await
        .map_err(|err| format!("the local peer list could not be read: {err:?}"))?
        .is_some();
    let synced = match local_has {
        true => None,
        false => Some(sync_mutuals(remote, cid, SyncCause::DialMissed, windows).await),
    };
    Ok(plan(local_has, peer_cid, synced.as_ref()))
}

#[cfg(test)]
#[path = "pair_heal_tests.rs"]
mod tests;
