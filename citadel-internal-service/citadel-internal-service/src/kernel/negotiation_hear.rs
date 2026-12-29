//! The other end's `Hello` on each peer channel, kept as it arrives and again each time the peer
//! says it anew: what a listed server's check reads (vpn/usable.rs), and what a person who
//! shares their connection says to this session.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::debug;
use citadel_sdk::prelude::Ratchet;

use crate::kernel::CitadelWorkspaceService;

/// Keeps each `Hello` `peer` sends on session `cid`'s channel with it, until that channel ends.
pub(crate) fn hear<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer: u64,
) {
    let lane = this
        .server_connection_map
        .read()
        .get(&cid)
        .and_then(|conn| conn.hellos.peer_lane(peer).cloned());
    let Some(lane) = lane else {
        return;
    };
    let sessions = this.server_connection_map.clone();
    #[cfg(feature = "vpn")]
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        let connection = lane.connection();
        let mut seen = 0;
        while let Ok((count, hello)) = lane.peer_hello_after(seen).await {
            seen = count;
            #[cfg(feature = "vpn")]
            let offered = crate::kernel::vpn::person_news::offered(&this, cid, peer);
            match sessions.write().get_mut(&cid) {
                Some(conn) => conn.hellos.heard(peer, connection, hello),
                None => return,
            }
            #[cfg(feature = "vpn")]
            crate::kernel::vpn::person_news::heard(&this, cid, peer, offered).await;
        }
        debug!(target: "citadel", "[Negotiation] {cid}: the channel with {peer} said its last");
    }));
}
