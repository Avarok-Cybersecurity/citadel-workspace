//! What a dial does about the connection this session already lists with the contact: one the SDK
//! holds too is kept, and the dial refused; one it no longer holds is ended for the dial.

use super::cleanup_reported_peer;
use super::dial::ALREADY_CONNECTED;
use crate::kernel::reconnect::instance::PeerEnd;
use crate::kernel::responses::peer_ended::redial_begins;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::{error, info};
use citadel_sdk::prelude::{ProtocolRemoteExt, Ratchet};

/// Whether a stale connection with `peer_cid` was ended, or why the contact must not be dialled.
/// The dial that follows owes the supervisor its outcome (`peer_ended::redial_begins`).
pub(super) async fn end_if_stale<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> Result<bool, String> {
    let listed = {
        let lock = this.server_connection_map.read();
        lock.get(&cid)
            .and_then(|conn| conn.peers.get(&peer_cid).map(|peer| peer.instance))
    };
    let Some(instance) = listed else {
        return Ok(false);
    };
    info!(target: "citadel", "[PeerConnect] Peer {peer_cid} exists in internal state, checking SDK...");
    // "I could not ask" is not "the SDK has no such peer": taking it for that ended an
    // established channel over a transient stream error, while both sides believed it was up.
    let sessions = this.remote().sessions().await.map_err(|err| {
        info!(target: "citadel", "[PeerConnect] Failed to query SDK sessions: {err:?}; refusing rather than dropping the peer channel");
        format!(
            "Could not determine whether the channel to peer {peer_cid} is still open: {err:?}. \
             Nothing was changed; try again."
        )
    })?;
    let sdk_has_peer = sessions
        .sessions
        .iter()
        .filter(|session| session.cid == cid)
        .any(|session| {
            session
                .connections
                .iter()
                .any(|c| c.peer_cid == Some(peer_cid))
        });
    if sdk_has_peer {
        info!(target: "citadel", "[PeerConnect] BOUNDARY: Already connected to peer {peer_cid} (both internal and SDK have it)");
        return Err(format!("{ALREADY_CONNECTED} {peer_cid}"));
    }
    info!(target: "citadel", "[PeerConnect] BOUNDARY: Clearing stale peer {peer_cid} from session {cid} (SDK ratchet cleared)");
    // Only the connection the SDK was asked about: one that came up since is kept.
    let end = PeerEnd::Reported(instance);
    let Some(ended) = cleanup_reported_peer(&this.server_connection_map, cid, peer_cid, end) else {
        return Ok(false);
    };
    if let Err(err) = redial_begins(this, cid, peer_cid, &ended).await {
        error!(target: "citadel", "[PeerConnect] telling {cid}'s windows that {peer_cid}'s link ended: {err:?}");
    }
    Ok(true)
}
