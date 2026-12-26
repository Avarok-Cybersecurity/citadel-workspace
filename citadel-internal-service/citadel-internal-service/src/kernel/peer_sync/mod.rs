//! The agent's local peer list kept to the server's (the source of truth for who is paired).
//!
//! A dial finds its peer in the local list alone (the SDK's `find_target`), and the page's
//! "registered" is the server's list. The SDK brings the local list to the server's at a full
//! sign-in only, and a claim, a resume, a reconnect or a heal is none: a peer this copy lost, or
//! never learnt of (a registration answered on another device), stayed lost until the next full
//! sign-in. `sync_mutuals` is the one way the agent brings it back: after every connect of any
//! kind, and when a dial misses its peer. Every change it makes is logged under
//! `citadel::supervisor` with its cause and counts, never names; a restore is a WARN inside the
//! session's span, so opted-in telemetry carries it: a peer the server lists should never be
//! missing here, and each restore is that bug's signature.

mod io;
mod notice;
mod reconcile;

pub(crate) use io::MutualsIo;
pub(crate) use reconcile::Reconciled;

use crate::kernel::session_route::SessionRoute;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{MutualPeer, NodeRemote, Ratchet};

pub(crate) const LOG_TARGET: &str = "citadel::supervisor";

/// Why the list is being brought to the server's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SyncCause {
    /// A session came up: sign-in, claim, attach, handover, reconnect or heal.
    Connected,
    /// A dial did not find its peer in the local list.
    DialMissed,
}

impl SyncCause {
    fn as_str(self) -> &'static str {
        match self {
            SyncCause::Connected => "connect sync",
            SyncCause::DialMissed => "dial-miss sync",
        }
    }
}

/// Brings `cid`'s local peer list to the server's. Where the server cannot be asked, or the list
/// cannot be read or stored, the local list is left as it is (never emptied) and `Err` says why.
/// Contacts it removes are told to `windows`, with who removed each where the server kept it.
pub(crate) async fn sync_mutuals<R: Ratchet>(
    remote: &NodeRemote<R>,
    cid: u64,
    cause: SyncCause,
    windows: Option<SessionRoute>,
) -> Result<Reconciled, String> {
    let io = io::RemoteMutuals {
        remote,
        cid,
        windows,
    };
    sync_with(&io, cid, cause).await
}

pub(crate) async fn sync_with(
    io: &dyn MutualsIo,
    cid: u64,
    cause: SyncCause,
) -> Result<Reconciled, String> {
    let synced = try_sync(io).await;
    if let Ok((synced, before)) = &synced {
        if !synced.removed.is_empty() {
            tell_removed(io, cid, before, &synced.removed).await;
        }
    }
    let synced = synced.map(|(synced, _before)| synced);
    match &synced {
        Ok(synced) if synced.changed() => {
            let (count, restored, removed) = (
                synced.list.len(),
                synced.restored.len(),
                synced.removed.len(),
            );
            let was = count + removed - restored;
            let span = crate::telemetry::span::session_span(cid);
            let _entered = span.enter();
            if restored > 0 {
                warn!(target: LOG_TARGET, "{}: the local peer list lacked {restored} peer(s) the server lists; restored ({was} -> {count}, {removed} removed)", cause.as_str());
            } else {
                info!(target: LOG_TARGET, "{}: {removed} peer(s) the server no longer lists removed ({was} -> {count})", cause.as_str());
            }
        }
        Ok(_) => {}
        Err(why) => {
            warn!(target: LOG_TARGET, "{}: the local peer list was kept as it is: {why}", cause.as_str())
        }
    }
    synced
}

/// The reconciled list, and the local list it started from (for the removed contacts' names).
async fn try_sync(io: &dyn MutualsIo) -> Result<(Reconciled, Vec<MutualPeer>), String> {
    let before = io.local().await?;
    let server = io.server().await?;
    let now = io.local().await?;
    let synced = reconcile::reconcile(&before, &server, &now);
    if synced.changed() {
        io.store(synced.list.clone()).await?;
    }
    Ok((synced, before))
}

/// The windows are told every removal; a server that cannot say why leaves the reason unknown.
async fn tell_removed(io: &dyn MutualsIo, cid: u64, before: &[MutualPeer], removed: &[u64]) {
    let ended = io.ended().await.unwrap_or_else(|why| {
        warn!(target: LOG_TARGET, "who removed {} contact(s) is unknown: {why}", removed.len());
        None
    });
    io.tell(notice::removal_notice(
        cid,
        before,
        removed,
        ended.as_deref(),
    ));
}

/// A session of `cid` came up, by any path: the list is brought to the server's in the background,
/// so the connect does not wait on the question.
pub(crate) fn sync_after_connect<R: Ratchet>(
    remote: &NodeRemote<R>,
    cid: u64,
    windows: Option<SessionRoute>,
) {
    let remote = remote.clone();
    let _detached = crate::telemetry::span::spawn_in_span(
        crate::telemetry::span::session_span(cid),
        async move {
            let _synced = sync_mutuals(&remote, cid, SyncCause::Connected, windows).await;
        },
    );
}

#[cfg(test)]
#[path = "sync_tests.rs"]
mod tests;
