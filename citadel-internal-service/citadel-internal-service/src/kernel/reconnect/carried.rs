//! A contact whose link the SDK carries to the session's next sign-in.
//!
//! When a session's server link ends involuntarily, the SDK keeps each peer link that resumes
//! by proof, parked, and resumes it once the session is signed in again; the channel the agent
//! holds is the link's own and goes on working. So the entry of a contact whose link resumes
//! by proof is not lost with the server link: it is set aside, where nothing sends through it,
//! and, once the session's link is up again (`carried_rules::outcome`),
//!
//! - listed again when the link has resumed (it is not parked and the SDK holds it),
//! - ended, as any peer's end is, when the SDK reports the link's end or does not hold it.
//!
//! A dial of a carried contact waits a fixed time for one of the two, so it does not cross the
//! resume. A contact the person releases meanwhile goes at once (carried_release.rs).

use crate::kernel::reconnect::instance::{self, PeerEnd, PeerReport};
use crate::kernel::requests::peer::disconnect::DisconnectedConnection;
use crate::kernel::responses::peer_ended::peer_gone;
use crate::kernel::{CitadelWorkspaceService, Connection, PeerConnection};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{NetworkError, ProtocolRemoteExt, Ratchet};
use parking_lot::RwLock;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

pub(crate) use super::carried_rules::{
    carried_by_the_sdk, list_again, outcome, set_aside, Carried,
};
use super::{LinkState, LOG_TARGET};

/// How often a carried link is looked at.
const LOOK_EVERY: Duration = Duration::from_millis(200);
/// How long a dial waits for a carried link to resume or end, then goes ahead: below the 30 s
/// a window waits for a contact to connect.
pub(crate) const A_DIAL_WAITS: Duration = Duration::from_secs(25);
/// How long a session's carried links are watched: past the 5 minutes the SDK keeps one.
const WATCHED_FOR: Duration = Duration::from_secs(600);

/// Looks at `cid`'s carried contact `peer_cid` once, and lists it again or ends it if its link
/// has settled.
pub(crate) async fn look<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> Carried {
    let link_up = {
        let lock = this.server_connection_map.read();
        match lock.get(&cid) {
            Some(conn) if conn.carried.contains_key(&peer_cid) => conn.link == LinkState::Up,
            _ => return Carried::Absent,
        }
    };
    let parked = this
        .peer_paths
        .cell(cid, peer_cid)
        .is_some_and(|cell| cell.is_parked());
    let held_by_sdk = match (link_up, parked) {
        (true, false) => holds(this, cid, peer_cid).await,
        _ => None,
    };
    match outcome(link_up, parked, || held_by_sdk) {
        Carried::Listed => {
            let listed = {
                let mut lock = this.server_connection_map.write();
                lock.get_mut(&cid).is_some_and(|conn| {
                    let Connection { peers, carried, .. } = conn;
                    list_again(peers, carried, peer_cid)
                })
            };
            if listed {
                info!(target: LOG_TARGET, "[Reconnect] {cid}: the link with {peer_cid} resumed; it is listed again");
            }
            Carried::Listed
        }
        Carried::Ended => {
            let ended = take_ended(&this.server_connection_map, cid, peer_cid, PeerEnd::Gone);
            if let Some(ended) = ended {
                report_end(this, cid, peer_cid, ended).await;
            }
            Carried::Ended
        }
        undecided => undecided,
    }
}

/// Whether the SDK holds a link between `cid`'s session and `peer_cid`; `None` when it cannot
/// be asked.
pub(crate) async fn holds<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> Option<bool> {
    let sessions = this.remote().sessions().await.ok()?;
    let session = sessions.sessions.iter().find(|session| session.cid == cid);
    Some(session.is_some_and(|session| {
        session
            .connections
            .iter()
            .any(|connection| connection.peer_cid == Some(peer_cid))
    }))
}

/// Removes `cid`'s carried entry for `peer_cid` if `end` is about it.
pub(crate) fn take_ended<R: Ratchet>(
    map: &Arc<RwLock<HashMap<u64, Connection<R>>>>,
    cid: u64,
    peer_cid: u64,
    end: PeerEnd,
) -> Option<DisconnectedConnection<R>> {
    let mut lock = map.write();
    let carried = &mut lock.get_mut(&cid)?.carried;
    let taken = instance::take_reported_peer(carried, peer_cid, end, |peer: &PeerConnection<R>| {
        peer.instance
    });
    let PeerReport::Removed(peer_connection) = taken else {
        return None;
    };
    let subscribers = peer_connection.subscribers.clone();
    Some(DisconnectedConnection::P2P {
        peer_connection: Box::new(peer_connection),
        cid,
        peer_cid,
        subscribers,
    })
}

/// A carried contact's link ended: what any peer's end tells the supervisor and the windows.
pub(crate) async fn report_end<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    ended: DisconnectedConnection<R>,
) {
    info!(target: LOG_TARGET, "[Reconnect] {cid}: the carried link with {peer_cid} ended");
    this.prune_cid_scoped_state_of_ended_link(cid, peer_cid, ended.peer_listed());
    let told: Result<(), NetworkError> = peer_gone(this, cid, peer_cid, ended).await;
    if let Err(err) = told {
        warn!(target: LOG_TARGET, "[Reconnect] {cid}: telling of {peer_cid}'s end failed: {err:?}");
    }
}

/// Waits, at most `within`, until `cid`'s carried contact `peer_cid` is listed again or ended.
pub(crate) async fn settled<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    within: Duration,
) -> Carried {
    let waited = crate::rt::time::timeout(within, async {
        loop {
            match look(this, cid, peer_cid).await {
                Carried::Parked => crate::rt::time::sleep(LOOK_EVERY).await,
                settled => return settled,
            }
        }
    })
    .await;
    waited.unwrap_or(Carried::Parked)
}

/// Watches `cid`'s carried contacts from the moment its link is up again, so each is listed
/// again as soon as its link resumes, whether or not anything dials it. One still parked when
/// the watch ends is ended.
pub(crate) fn watch<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let peers: Vec<u64> = this
        .server_connection_map
        .read()
        .get(&cid)
        .map(|conn| conn.carried.keys().copied().collect())
        .unwrap_or_default();
    for peer_cid in peers {
        let this = this.clone();
        drop(crate::telemetry::span::spawn_in_span(
            crate::telemetry::span::session_span(cid),
            async move {
                if settled(&this, cid, peer_cid, WATCHED_FOR).await != Carried::Parked {
                    return;
                }
                // No park lasts this long: the entry is of a link nothing will resume.
                let ended = take_ended(&this.server_connection_map, cid, peer_cid, PeerEnd::Gone);
                if let Some(ended) = ended {
                    report_end(&this, cid, peer_cid, ended).await;
                }
            },
        ));
    }
}
