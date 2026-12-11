//! What a session's messenger hands up, taken in (serve.rs): each item to its reader (split.rs),
//! and what no reader keeps let go at once. Generic over the messenger's paths, so the in-memory
//! server can stand in for the C2S one in tests.

use super::split::Split;
use citadel_multipath::inbox::Received;
use citadel_multipath::messenger::{Clock, Entropy, Inbound, Messenger};
use citadel_multipath::outbox::OutboxStore;
use citadel_multipath::path::{PeerPath, ServerPath};
use citadel_multipath::state::{AccountState, DeviceCrypto};

/// Hands what the messenger produced to its readers, and lets go at once of what none of them
/// keeps:
/// - a wake, which says nothing (kernel/ilm/wake.rs) and which its sender holds until this
///   device acks it;
/// - an expiry receipt for one of this device's own deposits. Nothing here would change on one:
///   a send with a TTL was already replaced by its tombstone in this device's outbox, and a
///   send without one is sent again until it is acknowledged. The windows still get each
///   receipt as news (`MailboxTaken::expired`). Until it is let go, the mailbox is acked past
///   nothing after it, and fills.
pub(super) async fn absorb<S, P, A, C, K, O>(
    cid: u64,
    messenger: &mut Messenger<S, P, A, C, K, O>,
    arrived: &mut Split,
    more: Inbound,
) where
    S: ServerPath,
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    let receipts = more.expired.clone();
    arrived.absorb(more);
    let wakes = arrived.keep_wakes();
    if let Err(err) = commit_kept(messenger, &wakes).await {
        citadel_sdk::logging::warn!(target: "citadel", "[Mailbox] {cid}: a wake was not let go: {err}");
    }
    if receipts.is_empty() {
        return;
    }
    if let Err(err) = messenger.keep_expired(&receipts).await {
        citadel_sdk::logging::warn!(target: "citadel", "[Mailbox] {cid}: an expiry receipt was not let go: {err:?}");
    }
}

/// Commits what both readers kept (split.rs); nothing to commit is no request.
pub(super) async fn commit_kept<S, P, A, C, K, O>(
    messenger: &mut Messenger<S, P, A, C, K, O>,
    commit: &[Received],
) -> Result<(), String>
where
    S: ServerPath,
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    if commit.is_empty() {
        return Ok(());
    }
    messenger
        .commit(commit)
        .await
        .map_err(|err| format!("{err:?}"))
}

#[cfg(test)]
#[path = "absorb_tests.rs"]
mod tests;
