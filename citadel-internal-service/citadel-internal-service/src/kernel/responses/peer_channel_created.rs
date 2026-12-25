use crate::kernel::negotiation::{self, Lane};
use crate::kernel::peer_path::{adopt_restored_udp, PathWatch};
use crate::kernel::requests::peer::peer_read::spawn_read_stream;
use crate::kernel::session_route::SessionRoute;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, PeerConnectSuccess};
use citadel_sdk::logging::{error, info, warn};
use citadel_sdk::prelude::{
    connect_stage, ConnectStage, NetworkError, PeerChannelCreated, Ratchet,
};

/// Handle PeerChannelCreated events from the SDK.
///
/// This event is emitted when a P2P channel is successfully established.
/// For INITIATORS: The channel is typically captured by `connect_to_peer_custom` before reaching here.
/// For ACCEPTORS: The channel flows through here and must be stored to enable bidirectional messaging.
///
/// This handler:
/// 1. Extracts session_cid and peer_cid from the channel
/// 2. Adds the peer to the session's peers map (using the send half)
/// 3. Reads incoming messages from the receive half (requests/peer/peer_read.rs)
/// 4. Notifies the UI that the P2P connection is established
pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    peer_channel_created: PeerChannelCreated<R>,
) -> Result<(), NetworkError> {
    // Taken before the channel is consumed: this is the acceptor side's only
    // offer of a UDP channel, and a call needs it to avoid running media over the
    // reliable path.
    let udp_rx = peer_channel_created.udp_rx_opt;
    let mut channel = *peer_channel_created.channel;
    let session_cid = channel.get_session_cid();
    let peer_cid = channel.get_peer_cid();
    // Subscribed before the path is read, so no change falls between the report below and the
    // notifications that follow it.
    let path_watch = PathWatch::new(&channel.p2p_path_cell());
    this.peer_path_up(session_cid, peer_cid, channel.p2p_path_cell());
    let (path, upgrading) = path_watch.current();
    let negotiated = channel.session_security_settings();
    let peer_identity = crate::kernel::p2p_kex::mark(channel.peer_kex_identity());
    let peer_device = crate::kernel::p2p_kex::link_device(channel.peer_kex_identity());
    this.supervisors
        .set_path_control(session_cid, peer_cid, channel.path_control());
    if let Some(restored) = channel.take_restored_udp() {
        adopt_restored_udp(
            this.server_connection_map.clone(),
            session_cid,
            peer_cid,
            channel.connection_id(),
            restored,
        );
    }

    info!(target: "citadel", "[PeerChannelCreated] *** RECEIVED P2P CHANNEL *** session_cid={}, peer_cid={}, path={:?}", session_cid, peer_cid, path);
    info!(target: "citadel", "[PeerChannelCreated] This is the SDK event indicating successful P2P handshake");

    // Split the channel into send and receive halves
    let says = negotiation::session_says(&this.server_connection_map, session_cid);
    #[cfg_attr(target_arch = "wasm32", allow(unused_mut))]
    let mut hello = negotiation::open(&mut channel, &says, Lane::Peer(peer_cid));
    #[cfg(not(target_arch = "wasm32"))]
    this.take_datagram_pair(&channel, &mut hello).await;
    let (sink, stream) = channel.split();
    let instance = sink.connection_id();

    // Lock the server connection map and add the peer
    let mut server_connection_map = this.server_connection_map.write();

    if let Some(connection) = server_connection_map.get_mut(&session_cid) {
        // Check if peer already exists (initiator may have already added it via connect.rs)
        let peer_existed = connection.peers.contains_key(&peer_cid);

        if peer_existed {
            info!(target: "citadel", "[PeerChannelCreated] Peer {} already in peers map for session {} - updating with new channel", peer_cid, session_cid);
            // CRITICAL FIX: Always update the sink with the new channel.
            // In reconnection scenarios (e.g., hard disconnect then reconnect), the old sink
            // becomes stale but the peer entry still exists. Without updating, messages
            // sent through the old sink will fail.
            //
            // Also: Do NOT return early! The receive stream must be spawned even if
            // peer exists. In SIMULTANEOUS_CONNECT, both sides call PeerConnect.
            // The initiator's connect.rs sets up one stream, but this PeerChannelCreated event
            // may carry a DIFFERENT channel that also needs its stream consumed.
        }

        // Upserts in place: the sink is refreshed, but a live media session and
        // its UDP transport survive — a blind insert here used to drop the
        // existing entry, whose Drop aborted a mid-call inbound media pump.
        connection.add_peer_connection_channel_only(peer_cid, peer_device, sink, udp_rx);
        connection.hellos.peer(peer_cid, hello);
        connect_stage::reached(session_cid, peer_cid, ConnectStage::ChannelTaken);
        info!(target: "citadel", "[PeerChannelCreated] {} peer {} to session {} (channel only). Total peers: {}",
            if peer_existed { "Updated" } else { "Added" },
            peer_cid, session_cid, connection.peers.len());

        // The third hand-rolled copy of "route to whoever owns this session
        // right now" -- and the only one of the three that was correct. The
        // other two froze the uuid at spawn. One implementation now, so a
        // fourth caller cannot get it wrong: kernel/session_route.rs.
        let route = SessionRoute::new(
            connection.subscribers.clone(),
            this.tx_to_localhost_clients.clone(),
        );

        drop(server_connection_map);
        #[cfg(feature = "vpn")]
        crate::kernel::negotiation_hear::hear(this, session_cid, peer_cid);

        let pair = (session_cid, peer_cid);
        spawn_read_stream(this, route.clone(), stream, pair, instance, None);

        // Notify the UI that the P2P connection is established. Resolved
        // through the same route as the stream above, so a reclaim between the
        // channel being created and this line cannot send the success to the
        // connection that no longer owns the session.
        if route
            .send(InternalServiceResponse::PeerConnectSuccess(
                PeerConnectSuccess {
                    cid: session_cid,
                    peer_cid,
                    path,
                    upgrading,
                    session_security_settings: negotiated,
                    peer_identity,
                    request_id: None,
                },
            ))
            .is_empty()
        {
            warn!(target: "citadel", "[PeerChannelCreated] No localhost connection owns CID {session_cid} - PeerConnectSuccess dropped");
        }
        // Objects the account stored with this peer may wait for a re-key (kernel/revfs_seed).
        crate::kernel::revfs_seed::resume(this, session_cid);
        // After the success above, on the same route: the application hears of the connection
        // before any change to its path.
        let supervisors = this.supervisors.clone();
        let closed = this.end_when_path_closes(pair, instance);
        path_watch.forward(pair, instance, route, supervisors, closed);

        Ok(())
    } else {
        error!(target: "citadel", "[PeerChannelCreated] No connection found for session_cid={} in server_connection_map", session_cid);
        Err(NetworkError::generic(format!(
            "No connection found for session_cid={} in connection map",
            session_cid
        )))
    }
}
