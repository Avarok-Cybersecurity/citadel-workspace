//! The kill switch's block as a whole, whichever account it was for and also when none is signed
//! in: what is said of it, how it is ended without an account, and the watch over a block an
//! earlier run of the agent left.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::VpnBlockFailureReason;
use citadel_sdk::prelude::Ratchet;
use citadel_vpn_helper_client::HelperStatus;
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::watch;

use super::drive::holder;
use super::ended;
use super::off::{self, Lasts, Unsaved};
use super::tunnel::ask::TunnelStatus;
use super::untold::Untold;
use crate::kernel::CitadelWorkspaceService;

/// How long a turn-off is waited for before its window is told that no helper answers.
const ENDS_WITHIN: Duration = Duration::from_secs(12);
/// How often the helper is asked whether the block an earlier run left is still there.
const LOOK_EVERY: Duration = Duration::from_secs(5);

/// What the agent keeps of the block now in force.
#[derive(Debug, Clone, Default)]
pub(crate) struct BlockNotes {
    said: Arc<Mutex<Notes>>,
    /// Held while an end the helper told of is acted on: whoever comes second finds it known. It
    /// holds the end that could not be written, which the store reads back all the same, or the
    /// turn-off that a start-up file's agent said keeps its VPN off.
    pub(super) heard: Arc<citadel_io::tokio::sync::Mutex<Option<super::store::Known>>>,
    pub(super) untold: Arc<Untold>,
    pub(crate) unsaved: Arc<Unsaved>,
    pub(crate) wishes: Arc<super::address_seen::Wishes>,
}

#[derive(Debug, Default)]
struct Notes {
    workspace_answered: Option<bool>,
}

impl BlockNotes {
    /// A workspace server was dialled: whether it answered. One that did is not hidden by
    /// another that did not.
    pub(crate) fn dialled(&self, answered: bool) {
        let known = &mut self.said.lock().workspace_answered;
        *known = Some(answered || *known == Some(true));
    }

    pub(crate) fn workspace_answered(&self) -> Option<bool> {
        self.said.lock().workspace_answered
    }

    /// A block began or ended: what was said of the last one is over.
    pub(crate) fn forget(&self) {
        self.said.lock().workspace_answered = None;
    }
}

/// The block now, and when it ends by itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Block {
    pub(crate) blocked: bool,
    pub(crate) ends_utc_ms: Option<u64>,
}

const OPEN: Block = Block {
    blocked: false,
    ends_utc_ms: None,
};

type Said = Result<Block, VpnBlockFailureReason>;

/// As this agent's own tunnel knows it: the helper serves no second caller beside it.
fn of_tunnel(status: &TunnelStatus) -> Said {
    let blocked = status.blocking;
    blocked
        .map(|blocked| Block {
            blocked,
            ends_utc_ms: status.block_ends_utc_ms.filter(|_| blocked),
        })
        .ok_or(VpnBlockFailureReason::HelperNotAnswering)
}

/// As the helper says it while this agent runs no tunnel. Only its greeting says that nothing is
/// blocked: every other answer leaves it unknown.
fn of_helper(status: &HelperStatus, now_ms: u64) -> Said {
    match status {
        HelperStatus::Ready { hold_left_secs, .. } => Ok(Block {
            blocked: hold_left_secs.is_some(),
            ends_utc_ms: hold_left_secs.map(|secs| now_ms + u64::from(secs) * 1000),
        }),
        HelperStatus::Missing
        | HelperStatus::NeedsUpdate { .. }
        | HelperStatus::Busy
        | HelperStatus::RecoveryFailed { .. }
        | HelperStatus::NotTheAgent
        | HelperStatus::NotAuthorised => Err(VpnBlockFailureReason::HelperNotAnswering),
    }
}

/// A helper that is there and did not say: another caller has it, or it is not done restoring.
fn may_answer_later(status: &HelperStatus) -> bool {
    match status {
        HelperStatus::Busy | HelperStatus::RecoveryFailed { .. } => true,
        HelperStatus::Ready { .. }
        | HelperStatus::Missing
        | HelperStatus::NeedsUpdate { .. }
        | HelperStatus::NotTheAgent
        | HelperStatus::NotAuthorised => false,
    }
}

/// The block now.
pub(crate) async fn now<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) -> Said {
    let ours = holder(&this.vpn_tunnels).and_then(|cid| super::drive::tunnel_status(this, cid));
    match ours {
        Some(status) => of_tunnel(&status),
        None => {
            let status = crate::kernel::requests::vpn_helper_now(this).await;
            of_helper(&status, super::tunnel::machine::unix_ms())
        }
    }
}

/// Ends the block for a page with no signed-in account, and saves that VPN is off, so that it
/// stays off after a restart; with it, how long that lasts if it is not saved.
pub(crate) async fn end<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) -> Result<(Block, Option<Lasts>), VpnBlockFailureReason> {
    let (mut status, whose) = {
        let mut tunnels = this.vpn_tunnels.lock();
        let signed_in = this.server_connection_map.read();
        // Before any is turned off: a refusal leaves the block as it is.
        if tunnels
            .iter()
            .any(|(cid, t)| t.holds_the_helper() && signed_in.contains_key(cid))
        {
            return Err(VpnBlockFailureReason::InUseHere);
        }
        let mut held = None;
        let mut whose = Vec::new();
        // A start-up file's tunnel is ended below: only the helper's own record keeps it off after
        // a restart, and a stop on the tunnel's connection leaves none.
        let asked_here = this.vpn_startup.is_none();
        // The sessions of these were given up: nobody else can turn them off.
        for (cid, tunnel) in tunnels
            .iter_mut()
            .filter(|(_, t)| asked_here && t.holds_the_helper())
        {
            tunnel.turn_off();
            whose.push(*cid);
            held = Some(tunnel.status.clone());
        }
        (held, whose)
    };
    let ended = match &mut status {
        Some(status) => turned_off(status, ENDS_WITHIN).await,
        None => crate::kernel::requests::vpn_helper_stops(this).await,
    };
    if !ended {
        return Err(VpnBlockFailureReason::HelperNotAnswering);
    }
    // With no tunnel of this agent's the helper keeps the word until it is saved here.
    let lasts = off::save(this, &whose).await;
    this.vpn_block.forget();
    log::info!(target: "citadel", "[VPN] the block was ended from a page with no signed-in account");
    Ok((OPEN, lasts))
}

/// Whether the helper put everything back `within` that time. The tunnel goes on asking it when not.
pub(super) async fn turned_off(
    status: &mut watch::Receiver<TunnelStatus>,
    within: Duration,
) -> bool {
    use citadel_internal_service_types::vpn::VpnState;
    let off = status.wait_for(|status| status.state == VpnState::Off);
    matches!(
        citadel_io::tokio::time::timeout(within, off).await,
        Ok(Ok(_))
    )
}

/// Forgets what was said of the last block as `status`'s tunnel begins or ends one.
pub(crate) fn follow(
    notes: BlockNotes,
    mut status: watch::Receiver<TunnelStatus>,
) -> impl std::future::Future<Output = ()> + Send {
    // Read here, not when the task first runs: a change before that is one too.
    let mut blocked = status.borrow_and_update().blocking;
    async move {
        while status.changed().await.is_ok() {
            let now = status.borrow_and_update().blocking;
            if (now == Some(true)) != (blocked == Some(true)) {
                notes.forget();
            }
            blocked = now;
        }
    }
}

/// Watches a block an earlier run of the agent left until a tunnel takes it over or it ends, and
/// hears of an end nobody was there for: the person's traffic leaves without the VPN since.
pub(crate) fn watch_what_is_left<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) {
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        ended::take_up_untold(&this).await;
        let mut seen = false;
        loop {
            let status = crate::kernel::requests::vpn_helper_now(&this).await;
            match of_helper(&status, 0) {
                Ok(OPEN) => {
                    #[cfg(unix)]
                    super::server_addresses::block_is_over(&this);
                    this.vpn_block.forget();
                    // Not saved: the next sign-in asks again, and says so.
                    let _unsaved = ended::hear(&this, ended::told_by(&status)).await;
                    return;
                }
                Ok(_) => {
                    #[cfg(unix)]
                    super::server_addresses::block_is_on(&this, &status);
                    if !std::mem::replace(&mut seen, true) {
                        log::warn!(target: "citadel", "[VPN] an earlier run's kill switch still blocks this computer; {} turns the VPN off", citadel_vpn_helper_client::TURN_VPN_OFF);
                    }
                }
                // No helper this agent can use: there is nothing to wait for.
                Err(_) if !seen && !may_answer_later(&status) => return,
                Err(_) => {}
            }
            citadel_io::time::sleep(LOOK_EVERY).await;
            // A tunnel made since then has the block, and says for itself how it ends.
            if !this.vpn_tunnels.lock().is_empty() {
                return;
            }
        }
    }));
}

#[cfg(test)]
#[path = "block_tests.rs"]
mod tests;
