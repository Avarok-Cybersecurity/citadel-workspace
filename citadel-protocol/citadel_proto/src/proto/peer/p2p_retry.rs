//! One recovery cycle of a P2P path campaign: retries, each after its backoff and a rendezvous
//! with the peer, until a route attaches, both peers are out of retries, or the campaign must end.

use super::coordination::PATH_LOST;
use super::p2p_campaign::{
    RECOVERY_ATTEMPTS, RECOVERY_BACKOFF, RECOVERY_BACKOFF_MAX, RENDEZVOUS_TIMEOUT,
};
use super::p2p_outcome::StageFailure;
use super::p2p_path::{P2pPath, P2pPathCell};
use super::p2p_rearm::{self, RearmSlot};
use crate::proto::link::server_look::APART;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::{CitadelSession, WeakSession};
use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::{Duration, Instant};
use citadel_types::proto::UdpMode;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use std::convert::Infallible;
use std::future::Future;

/// Where a campaign's retries stand.
pub(crate) struct Schedule {
    pub budget: u32,
    pub backoff: Duration,
    /// Whether the next retry waits its backoff first: after a fall-back it does (hysteresis),
    /// right after a re-arm it does not (the application asked now).
    pub wait_first: bool,
}

impl Schedule {
    pub(crate) fn fresh(wait_first: bool) -> Self {
        Self {
            budget: RECOVERY_ATTEMPTS,
            backoff: RECOVERY_BACKOFF,
            wait_first,
        }
    }
}

pub(crate) enum RetryEnd {
    Attached,
    /// Out of retries; the campaign gives up and parks.
    Exhausted,
    /// The peer did not meet a retry: the campaign ends.
    Unmet {
        failure: StageFailure,
        elapsed: Duration,
    },
    /// The connection closed: the campaign ends.
    Ended,
}

pub(crate) struct Retry<'a> {
    pub cell: &'a P2pPathCell,
    pub app: &'a NetworkEndpoint,
    pub slot: &'a RearmSlot,
    /// The UDP mode the connection began with.
    pub udp_mode: UdpMode,
    pub peer_cid: u64,
}

impl Retry<'_> {
    /// An attempt the network's change overtook says nothing of the network the device is on now:
    /// another is asked for at once, with a fresh budget on both ends. `false` for one that failed
    /// by itself.
    pub(crate) fn ask_again_if_overtaken(&self, udp_mode: UdpMode) -> bool {
        let overtaken = self.cell.move_slot().restart().is_overtaken();
        if overtaken {
            self.slot.request(udp_mode == UdpMode::Enabled);
        }
        overtaken
    }

    pub(crate) async fn run<F, Fut>(&self, schedule: &mut Schedule, attempt: &F) -> RetryEnd
    where
        F: Fn(Instant, UdpMode, Instant) -> Fut,
        Fut: Future<Output = bool>,
    {
        let peer_cid = self.peer_cid;
        loop {
            // A side out of retries goes straight to the rendezvous, where both agree to park
            // (or, if either was asked to upgrade, to a fresh budget).
            if schedule.budget > 0 {
                self.cell.resume_upgrading();
                if schedule.wait_first {
                    citadel_io::time::sleep(schedule.backoff).await;
                    schedule.backoff = (schedule.backoff * 2).min(RECOVERY_BACKOFF_MAX);
                }
            }
            schedule.wait_first = true;
            if self.cell.is_closed() {
                return RetryEnd::Ended;
            }
            let coordinating_since = Instant::now();
            let meet = p2p_rearm::rendezvous(self.app, self.slot, self.udp_mode, schedule.budget);
            let retry = match citadel_io::time::timeout(RENDEZVOUS_TIMEOUT, meet).await {
                Ok(Ok(retry)) => retry,
                unmet => {
                    log::info!(target: "citadel", "Peer {peer_cid} did not meet the P2P retry; staying on the server relay");
                    let failure = match unmet {
                        Err(_elapsed) => StageFailure::Timeout,
                        Ok(_) => StageFailure::Signalling,
                    };
                    return RetryEnd::Unmet {
                        failure,
                        elapsed: coordinating_since.elapsed(),
                    };
                }
            };
            if retry.budget == 0 {
                log::info!(target: "citadel", "P2P route to peer {peer_cid} not restored with no retries left; staying on the server relay");
                return RetryEnd::Exhausted;
            }
            schedule.budget = retry.budget - 1;
            self.cell.resume_upgrading();
            self.cell.move_slot().restart().opens();
            log::info!(target: "citadel", "Opening a new P2P route to peer {peer_cid}");
            // The UDP channel belonged to the lost route; a retry restores it only when asked.
            if attempt(Instant::now(), retry.udp_mode, coordinating_since).await {
                log::info!(target: "citadel", "P2P route to peer {peer_cid} restored");
                return RetryEnd::Attached;
            }
            schedule.wait_first = !self.ask_again_if_overtaken(retry.udp_mode);
        }
    }
}

/// Waits until the connection's P2P route is lost on either side, so both peers enter the retry
/// together. Each side learns of a dead path only from its own transport, and QUIC's idle timer
/// can tell one side a whole idle period after the other: longer than the first side waits at the
/// retry's rendezvous, so the two never met and the campaign ended. Both wait in one
/// `net_select` on [`PATH_LOST`]. The side that loses
/// the route wakes the other, which cuts its own route (`cut`) and falls back too. `false` as for
/// [`wait_for_fall_back`].
pub(crate) async fn wait_for_shared_fall_back(
    cell: &P2pPathCell,
    app: &NetworkEndpoint,
    cut: impl FnOnce(),
) -> bool {
    // Only a fall-back the campaign will retry wakes the peer; a closing connection ends the
    // campaign (and this wait) by its cancellation.
    let lost_here = async {
        if wait_for_fall_back(cell).await {
            return;
        }
        std::future::pending::<()>().await
    };
    match app.on(PATH_LOST).net_select(lost_here).await {
        Ok(woken) if woken.value.is_none() => {
            log::info!(target: "citadel", "The peer lost the direct route; falling back with it");
            cut();
        }
        Ok(_) => {}
        Err(err) => {
            log::warn!(target: "citadel", "Could not share the direct route's loss with the peer: {err}");
        }
    }
    wait_for_fall_back(cell).await
}

/// Waits until the connection's P2P route is lost. `false` when the connection closed instead,
/// or when no campaign can retry.
pub(crate) async fn wait_for_fall_back(cell: &P2pPathCell) -> bool {
    let mut rx = cell.subscribe();
    loop {
        let status = *rx.borrow_and_update();
        if status.path == P2pPath::ServerRelay {
            return status.upgrading && !cell.is_closed();
        }
        if rx.changed().await.is_err() {
            return false;
        }
    }
}

/// Takes the connection to `peer_cid` off its P2P route.
pub(crate) fn cut_route<R: Ratchet, T: PlatformOps>(session: &WeakSession<R, T>, peer_cid: u64) {
    if let Some(session) = CitadelSession::upgrade_weak(session) {
        let _ = inner_mut_state!(session.state_container).cut_direct_route(peer_cid);
    }
}

/// From each loss of the pair's route until it has one again or gives up, looks at once and then
/// every `APART` whether the server is in reach: the peer is found over it, and no silent route is
/// left to give a reason to look. Even the loss itself is told to the peer over the server.
pub(crate) async fn watch_server<L>(cell: &P2pPathCell, look: impl Fn() -> L) -> Infallible {
    let mut status = cell.subscribe();
    let mut had_route = false;
    loop {
        let now = *status.borrow_and_update();
        had_route |= now.is_p2p();
        let closed = if had_route && !now.is_p2p() && now.upgrading {
            let _ = look();
            let changed = citadel_io::time::timeout(APART, status.changed()).await;
            matches!(changed, Ok(Err(_)))
        } else {
            status.changed().await.is_err()
        };
        if closed {
            std::future::pending::<Infallible>().await;
        }
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "p2p_retry_tests.rs"]
mod tests;
