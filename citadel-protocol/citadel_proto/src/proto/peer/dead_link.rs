//! A peer connection whose rekey rounds keep failing while it runs is ended, so that a working
//! one can be made.
//!
//! In CI (files-without-an-installed-agent, run 50457724214) nothing the installed agent sent
//! the page was acted on from one moment on. Its rounds with the page timed out at 60 s, one
//! after another, then the stale-declaration recovery reset and retried, for minutes, while
//! every message and the next file waited. The stream stayed open, so nothing ended the
//! connection, and nothing makes a new one while the old one stands.
//!
//! What counts (reattach v3, P2P.md §6). A round can also fail because the peer is away rather
//! than the link dead, and v3 keeps such a link:
//! - A round that fails while the link is parked (the peer's session ended involuntarily, or
//!   this end's did and the link is carried to its next session) waited for a peer that was
//!   gone. It is not counted, and a link that resumes starts its count again.
//! - A link v3 can park (it resumes by proof, on managed links) may be failing because the
//!   server holds its peer's dropped session, and the server parks it, with a `SessionParked`
//!   `Disconnect`, when that hold's grace ends. Such a link is ended only once its rounds have
//!   gone on failing, neither parked nor cleared, for the node's reattach grace past the
//!   threshold. A link that cannot park is ended at the threshold.
//!
//! How it ends. Both sessions are up and the link is running, so there is nothing to park or
//! carry: it is the same `Disconnect` the application sends with `PeerRemote::disconnect`, with no
//! reason (`SessionParked` is the server's alone, and would leave the peer parked for a resume
//! nobody presents), naming this connection, so a connection that has since replaced it is not
//! ended. The application's P2P reconnect then makes a fresh one.

use crate::proto::disconnect_tracker::DisconnectToken;
use crate::proto::link::{LinkManagerMode, ManagedLinks};
use crate::proto::peer::disconnect_request::p2p_disconnect_request;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::peer_layer::PeerConnectionType;
use crate::proto::remote::NodeRemote;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::watch;
use citadel_link::Clock;
use citadel_types::proto::VirtualConnectionType;
use std::sync::Arc;
use std::time::Duration;

/// Failed rounds in a row that end a running connection. One can fail for reasons that pass:
/// the two ends opening rounds at once, a frame overtaken across a path switch. A second in a
/// row, with nothing completed for at least two round deadlines (60 s each), is a link that
/// carries nothing this end sends, and retrying the round cannot change that.
pub(crate) const DEAD_AFTER_FAILED_ROUNDS: u32 = 2;

/// What a connection's failed rounds are read against.
pub(crate) struct Watched {
    /// The manager's `failed_rounds_in_a_row`.
    pub(crate) failed: watch::Receiver<u32>,
    /// The path's park generation, `None` while the link runs (`ParkSlot::watch_parked`).
    pub(crate) parked: watch::Receiver<Option<u64>>,
    /// The grace a link v3 can park is given; `None` on a node whose links are not managed.
    pub(crate) parking: Option<Parking>,
}

/// The grace a link that v3 can park is given before its failed rounds end it.
pub(crate) struct Parking {
    pub(crate) clock: Arc<dyn Clock>,
    pub(crate) grace: Duration,
    /// Whether the link resumes by proof now: it starts to once both resumption offers are
    /// counted, after the connection is made.
    pub(crate) resumable: Box<dyn Fn() -> bool + Send + Sync>,
}

impl Parking {
    fn of(links: &ManagedLinks, path: P2pPathCell) -> Self {
        Parking {
            clock: links.clock().clone(),
            grace: links.reattach_grace(),
            resumable: Box::new(move || path.resumes_by_proof()),
        }
    }
}

/// Resolves `true` once the link is dead by the rules above, or `false` once the manager or the
/// path ends first.
pub(crate) async fn until_dead(watched: Watched) -> bool {
    let Watched {
        mut failed,
        mut parked,
        parking,
    } = watched;
    // Failures counted before the link last ran: a park's, never the link's.
    let mut before_running = 0u32;
    loop {
        if parked.borrow_and_update().is_some() {
            let live = citadel_io::tokio::select! {
                resumed = async { parked.wait_for(Option::is_none).await.is_ok() } => resumed,
                changed = failed.changed() => changed.is_ok(),
            };
            if !live {
                return false;
            }
            if parked.borrow().is_none() {
                before_running = *failed.borrow();
            }
            continue;
        }
        let count = *failed.borrow_and_update();
        // A completed round clears the count, and with it what came before.
        before_running = before_running.min(count);
        let dead_at = before_running.saturating_add(DEAD_AFTER_FAILED_ROUNDS);
        if count >= dead_at {
            let Some(parking) = parking.as_ref().filter(|parking| (parking.resumable)()) else {
                return true;
            };
            let deadline = parking.clock.now().after(parking.grace);
            // Later failures do not restart the grace; a cleared count or a park does.
            let cleared = async { failed.wait_for(|n| *n < dead_at).await.is_ok() };
            let parks = async { parked.wait_for(Option::is_some).await.is_ok() };
            let went_on = citadel_io::tokio::select! {
                () = parking.clock.sleep_until(deadline) => None,
                live = cleared => Some(live),
                live = parks => Some(live),
            };
            match went_on {
                None => return true,
                Some(false) => return false,
                Some(true) => continue,
            }
        }
        let live = citadel_io::tokio::select! {
            changed = failed.changed() => changed.is_ok(),
            changed = parked.changed() => changed.is_ok(),
        };
        if !live {
            return false;
        }
    }
}

/// Ends the connection `token` names once [`until_dead`] says so; returns without a word if the
/// connection ends first.
async fn end_when_dead<R: Ratchet>(
    watched: Watched,
    node_remote: NodeRemote<R>,
    peer_conn_type: PeerConnectionType,
    token: Option<DisconnectToken>,
) {
    if !until_dead(watched).await {
        return;
    }
    log::warn!(target: "citadel", "Ending the connection to peer {}: {DEAD_AFTER_FAILED_ROUNDS} rekey rounds in a row failed while it ran, so nothing sent there is acted on ({token:?})",
        peer_conn_type.get_original_target_cid());
    let request = p2p_disconnect_request(peer_conn_type, token, None);
    if let Err(err) = node_remote.send(request).await {
        log::warn!(target: "citadel", "Could not end the dead connection to peer {}: {err:?}",
            peer_conn_type.get_original_target_cid());
    }
}

/// Watches the connection `token` names, on `path`, for as long as it lives, when it is a P2P
/// one: a C2S connection is never ended here.
pub(crate) fn watch<R: Ratchet>(
    connection: VirtualConnectionType,
    failed: watch::Receiver<u32>,
    path: &P2pPathCell,
    mode: &LinkManagerMode,
    node_remote: NodeRemote<R>,
    token: Option<DisconnectToken>,
) {
    let Some(peer_conn_type) = connection.try_as_peer_connection() else {
        return;
    };
    let watched = Watched {
        failed,
        parked: path.park_slot().watch_parked(),
        parking: mode.managed().map(|links| Parking::of(links, path.clone())),
    };
    spawn!(end_when_dead(watched, node_remote, peer_conn_type, token));
}

#[cfg(test)]
#[path = "dead_link_tests.rs"]
mod tests;
