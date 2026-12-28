//! The person releases a contact whose link the SDK carries.
//!
//! The entry goes at once, so the contact is never listed again, and the supervisor and the
//! windows hear what they hear of any release. The SDK still holds the parked link and may
//! resume it; once the session's link is up and the link is not parked, a link the SDK holds
//! with the contact is ended there, as a release of a listed contact ends it.

use super::carried::{holds, outcome, take_ended, Carried};
use super::instance::PeerEnd;
use super::{LinkState, LOG_TARGET};
use crate::kernel::requests::peer::disconnect::DisconnectedConnection;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{ProtocolRemoteExt, ProtocolRemoteTargetExt, Ratchet};
use std::time::Duration;

/// How often the released link is looked at.
const LOOK_EVERY: Duration = Duration::from_millis(200);
/// How long it is looked for: past the 5 minutes the SDK keeps a parked link.
const LOOKED_FOR: Duration = Duration::from_secs(600);

/// Takes `cid`'s set-aside entry for `peer_cid`, if it has one, and ends the SDK's link with
/// that contact when it has resumed. The caller tells the supervisor and the windows.
pub(crate) fn release<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> Option<DisconnectedConnection<R>> {
    // Read before the caller prunes the pair's state, which forgets the cell.
    let cell = this.peer_paths.cell(cid, peer_cid);
    let released = take_ended(
        &this.server_connection_map,
        cid,
        peer_cid,
        PeerEnd::Requested,
    )?;
    let link = match &released {
        DisconnectedConnection::P2P {
            peer_connection, ..
        } => peer_connection.instance,
        DisconnectedConnection::C2S { .. } => None,
    };
    if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
        let _ = conn.releasing.insert(peer_cid, link);
    }
    info!(target: LOG_TARGET, "[Reconnect] {cid}: {peer_cid} was released while its link was carried");
    let this = this.clone();
    drop(crate::telemetry::span::spawn_in_span(
        crate::telemetry::span::session_span(cid),
        async move {
            let resumed = citadel_io::time::timeout(LOOKED_FOR, async {
                loop {
                    let link_up = still_due(&this, cid, peer_cid)?;
                    let parked = cell.as_ref().is_some_and(|cell| cell.is_parked());
                    let held = match (link_up, parked) {
                        (true, false) => holds(&this, cid, peer_cid).await,
                        _ => None,
                    };
                    match outcome(link_up, parked, || held) {
                        Carried::Parked => citadel_io::time::sleep(LOOK_EVERY).await,
                        settled => return Some(settled == Carried::Listed),
                    }
                }
            })
            .await;
            // Asked again: an end reported or a new link listed since stops the release.
            if resumed == Ok(Some(true)) && still_due(&this, cid, peer_cid).is_some() {
                let ended = match this.remote().find_target(cid, peer_cid).await {
                    Ok(link) => link.disconnect().await,
                    Err(err) => Err(err),
                };
                if let Err(err) = ended {
                    warn!(target: LOG_TARGET, "[Reconnect] {cid}: ending the released link with {peer_cid}: {err:?}");
                }
            }
            finish(&this, cid, peer_cid);
        },
    ));
    Some(released)
}

/// Whether the session's link is up, while the release of `peer_cid` is still due: `None` once
/// the session is gone, the carried link's end was reported (`link_ended`), or a new link with the
/// contact is listed, which the release must not end.
fn still_due<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> Option<bool> {
    let lock = this.server_connection_map.read();
    let conn = lock.get(&cid)?;
    (conn.releasing.contains_key(&peer_cid) && !conn.peers.contains_key(&peer_cid))
        .then_some(conn.link == LinkState::Up)
}

/// The SDK reported `end` for a link with `peer_cid`: if it is about the released one, nothing
/// is left for the release to end.
pub(crate) fn link_ended<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    end: PeerEnd,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
        let _ =
            super::instance::take_reported_peer(&mut conn.releasing, peer_cid, end, |link| *link);
    }
}

/// The release of `peer_cid` is over.
fn finish<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
        let _ = conn.releasing.remove(&peer_cid);
    }
}

/// Waits, at most until `until`, for the release of `peer_cid` to be over: a dial made before
/// then would be refused as already connected, or have its link ended as the released one.
pub(crate) async fn finished<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    until: citadel_io::time::Instant,
) {
    let due = || {
        let lock = this.server_connection_map.read();
        lock.get(&cid)
            .is_some_and(|conn| conn.releasing.contains_key(&peer_cid))
    };
    while due() && citadel_io::time::Instant::now() < until {
        citadel_io::time::sleep(LOOK_EVERY).await;
    }
}
