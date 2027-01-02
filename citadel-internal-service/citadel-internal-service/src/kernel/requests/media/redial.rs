//! The effect of renegotiate.rs: re-dials a peer connection that has no UDP channel, with one.
//!
//! The old connection is ended and a new one dialled as the agent dials when no window asks
//! (`dial_as_agent`: UDP on, the chat's level, the session's relay servers). The dialler's mode is
//! the mode both ends use, so this works whatever the peer's agent or page is. Messages are not
//! lost to it: ILM holds them across the redial as across any reconnection.

use super::renegotiate::{on_no_channel, redialling, NoChannel, Redial, REDIAL_BUDGET};
use crate::kernel::requests::peer::disconnect::{cleanup_state, disconnect_removed};
use crate::kernel::responses::peer_ended::redial_begins;
use crate::kernel::supervisor::{dial_as_agent, DialOutcome, Signal};
use crate::kernel::{CitadelWorkspaceService, Connection};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::MediaRefusal;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{Ratchet, TrafficClass};
use web_time::Instant;

/// The refusal while a call's re-dial is under way. With `PathPending`, so the window asks again.
pub(crate) const MEDIA_CHANNEL_PENDING: &str =
    "the call's media channel to this device is being set up; the call starts once it is";

/// The refusal once a call's re-dial ended without bringing a media channel.
pub(crate) const MEDIA_CHANNEL_FAILED: &str =
    "a media channel to this device could not be set up, even after reconnecting to it; a \
     firewall or VPN on either side may be blocking it. Try again later, or from another network";

/// The refusal while a file transfer moves over the link a re-dial would end. Not `PathPending`:
/// a transfer can outlast a window's connect deadline, and the person can see when it is done.
pub(crate) const MEDIA_TRANSFER_MOVING: &str =
    "finishing a file transfer with this person; try the call again when it completes";

type Refusal = (&'static str, Option<MediaRefusal>);

/// `cid`'s connection to `peer_cid` has no UDP channel: re-dials it if this call has not yet
/// (renegotiate.rs) and no file transfer is moving over it (`transfer`, read by the caller under
/// the lock it holds), and says what the call is told meanwhile.
pub(super) fn no_channel<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    transfer: bool,
) -> Refusal {
    let now = Instant::now();
    let decision = {
        let mut redials = this.peer_paths.redials();
        let decision = on_no_channel(redials.get(&(cid, peer_cid)).copied(), now, transfer);
        if decision == NoChannel::Redial {
            redials.insert(
                (cid, peer_cid),
                Redial {
                    at: now,
                    ended: false,
                },
            );
        }
        decision
    };
    match decision {
        NoChannel::Redial => {
            info!(target: "citadel", "[Media] {cid}: the link to {peer_cid} has no UDP channel; re-dialling it with one");
            drop(crate::rt::spawn(redial(this.clone(), cid, peer_cid, now)));
            refusal_while_under_way()
        }
        NoChannel::Wait => refusal_while_under_way(),
        NoChannel::Spent => (MEDIA_CHANNEL_FAILED, None),
        NoChannel::TransferMoving => (MEDIA_TRANSFER_MOVING, None),
    }
}

/// Whether a file transfer is moving over `cid`'s link to `peer_cid` (kernel/held_transfers.rs).
pub(super) fn transfer_moving<R: Ratchet>(conn: Option<&Connection<R>>, peer_cid: u64) -> bool {
    conn.is_some_and(|conn| conn.held_transfers.moving_with(peer_cid))
}

/// What a call is told while its re-dial is under way.
pub(super) fn refusal_while_under_way() -> Refusal {
    (MEDIA_CHANNEL_PENDING, Some(MediaRefusal::PathPending))
}

/// Whether a call's re-dial of `cid`'s link to `peer_cid` is under way: an open that finds no
/// connection then waits for it instead of failing.
pub(super) fn under_way<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> bool {
    let prior = this.peer_paths.redials().get(&(cid, peer_cid)).copied();
    redialling(prior, Instant::now())
}

async fn redial<T: IOInterface + Sync, R: Ratchet>(
    this: CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    at: Instant,
) {
    // A transfer that began since the decision keeps its link: no re-dial is spent on it, so the
    // next open is told about the transfer instead.
    let began = transfer_moving(this.server_connection_map.read().get(&cid), peer_cid);
    if began {
        info!(target: "citadel", "[Media] {cid}: a file transfer with {peer_cid} began; not re-dialling");
        this.peer_paths.redials().remove(&(cid, peer_cid));
        return;
    }
    let ended = async {
        if let Some(removed) = cleanup_state(&this.server_connection_map, cid, Some(peer_cid)) {
            // The link's per-peer state goes with it, as at any peer teardown; the re-dial's own
            // record is not part of it (peer_paths.rs).
            this.prune_cid_scoped_state_of_ended_link(cid, peer_cid, removed.peer_listed());
            if let Err(err) = redial_begins(&this, cid, peer_cid, &removed).await {
                warn!(target: "citadel", "[Media] {cid}: telling the windows the link to {peer_cid} ended: {err:?}");
            }
            if let Err(err) = disconnect_removed(this.remote(), &removed).await {
                warn!(target: "citadel", "[Media] {cid}: ending the link to {peer_cid} before re-dialling: {err:?}");
            }
        }
        dial_as_agent(this.clone(), cid, peer_cid, TrafficClass::Unreliable).await
    };
    let outcome = match citadel_io::time::timeout(REDIAL_BUDGET, ended).await {
        Ok(outcome) => {
            info!(target: "citadel", "[Media] {cid}: re-dialled {peer_cid} for a UDP channel: {outcome:?}");
            outcome
        }
        Err(_) => {
            warn!(target: "citadel", "[Media] {cid}: re-dialling {peer_cid} did not finish within {REDIAL_BUDGET:?}");
            DialOutcome::Failed
        }
    };
    // However it went: a dial that failed is the supervisor's to follow.
    this.supervisors
        .signal(cid, Signal::Dialled(peer_cid, outcome));
    if let Some(redial) = this.peer_paths.redials().get_mut(&(cid, peer_cid)) {
        if redial.at == at {
            redial.ended = true;
        }
    }
}
