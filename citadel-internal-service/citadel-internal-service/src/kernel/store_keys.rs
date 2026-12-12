//! The shapes of the LocalDB keys the agent's own stores use, in one place.

use crate::kernel::conversations::store::PAGINATED_PREFIX;

/// The updater's auto-install setting (kernel/updates). In the agent's own bucket, under the name
/// it shipped with; reserved from windows like every `agent:` key (requests/local_db), so only
/// `UpdateSetSettings` changes it. Here rather than beside the updater because the reservation
/// holds in every build, the in-page agent's included, and that one has no updater.
pub const AUTO_INSTALL_KEY: &str = "agent_update_auto_install";

/// The account a scoped conversation record belongs to:
/// `msgs_with_peer_{owner}_with_{peer}_…`. A legacy, peer-only key names no owner.
pub(crate) fn conversation_owner(key: &str) -> Option<u64> {
    conversation_parties(key).map(|(owner, _)| owner)
}

/// The account a scoped conversation record belongs to, and the peer it is with.
pub(crate) fn conversation_parties(key: &str) -> Option<(u64, u64)> {
    let rest = key.strip_prefix(PAGINATED_PREFIX)?;
    let (owner, rest) = rest.split_once("_with_")?;
    let (peer, _record) = rest.split_once('_')?;
    Some((owner.parse().ok()?, peer.parse().ok()?))
}

/// The pause record the web UI keeps for one contact, in the session's own
/// LocalDB (`p2p-pause/pause-rules.ts`, `pauseKey`).
pub(crate) fn pause_key(peer_cid: u64) -> String {
    format!("p2p_paused_peer_{peer_cid}")
}
