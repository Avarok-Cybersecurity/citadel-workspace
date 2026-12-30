//! Deliver: a wrapped P2P route attached to its connection (the second half of what
//! `handle_p2p_stream` did): the CID tiebreak of `insert_direct_p2p_connection`, the path cell,
//! the UDP loader, the task that reports the connection's end to the kernel, and the task that
//! carries the stream and falls back to the relay when it ends.

use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::oneshot::channel;
use citadel_types::prelude::UdpMode;

use super::disconnect_task::{report_disconnects, DisconnectReport};
use super::stream_end::{carry_stream, CarriedStream};
use super::wrap::WrappedP2pStream;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::udp_internal_interface::UdpSplittableTypes;
use crate::proto::peer::p2p_conn_handler::{generic_error, DirectP2PRemote};
use crate::proto::session::CitadelSession;
use crate::proto::state_container::P2PDisconnectSignal;

/// How a route becomes the connection's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Attach {
    /// An upgrade (or a duplicate of one): the dual-connect tie-breaker decides.
    Upgrade,
    /// A sideways move from the route `from_route`, which is handed back still running
    /// (`peer::route_move`).
    Move { from_route: u64 },
    /// Beside the connection's route, kept warm and carrying nothing (`moves::spare`).
    Spare,
}

/// Attaches `wrapped` as its connection's direct (or TURN) route. Refused, with nothing left
/// behind, when the connection it was bound to no longer exists. A move returns the route it
/// left.
pub(crate) fn attach_p2p_stream<R: Ratchet, T: PlatformOps>(
    wrapped: WrappedP2pStream<R, T>,
    how: Attach,
) -> std::io::Result<Option<DirectP2PRemote>> {
    let WrappedP2pStream {
        session: sess,
        facts,
        peer_cid,
        session_cid,
        kernel_tx,
        connection_id,
        sink,
        stream,
        primary_rx,
        header_obfuscator,
        meter,
        route_meter,
        udp_conn,
        inbound_handle,
        remote,
        stopper_rx,
        handshake_rtt,
        quic_conn,
    } = wrapped;
    let implcid = session_cid.get().unwrap_or(0);
    let writer_future = CitadelSession::<R, T>::outbound_stream(
        primary_rx,
        sink,
        header_obfuscator.clone(),
        meter.clone(),
    );
    let reader_future = CitadelSession::execute_inbound_stream(
        stream,
        sess.clone(),
        Some(inbound_handle),
        header_obfuscator,
        meter,
        None,
    );
    let route_id = remote.route_id;
    let (p2p_dc_tx, p2p_dc_rx) = channel::<P2PDisconnectSignal>();

    let mut state_container = inner_mut_state!(sess.state_container);
    let left = match how {
        Attach::Upgrade => state_container
            .insert_direct_p2p_connection(remote, peer_cid, implcid, Some(p2p_dc_tx))
            .map(|()| None),
        Attach::Move { from_route } => state_container
            .move_direct_p2p_connection(remote, peer_cid, from_route, Some(p2p_dc_tx))
            .map(Some),
        Attach::Spare => state_container
            .keep_warm(peer_cid, remote)
            .map(|_| None)
            .ok_or_else(|| citadel_io::NetworkError::msg("the connection is gone")),
    }
    .map_err(|err| generic_error(err.into_string()))?;

    let endpoint = state_container
        .active_virtual_connections
        .get(&peer_cid)
        .and_then(|vconn| vconn.endpoint_container.as_ref());
    // A route the tie-breaker refused is not the connection's: it gets no path, no measurement
    // and no datagram channel.
    let is_current = endpoint
        .and_then(|endpoint| endpoint.direct_p2p_remote.as_ref())
        .is_some_and(|remote| remote.route_id == route_id);
    let cell = endpoint.map(|endpoint| endpoint.p2p_path.clone());
    if let Some(endpoint) = endpoint {
        if is_current {
            let quality = crate::proto::peer::p2p_path_quality::RouteQuality {
                relay: facts.relay.clone(),
                rtt: Some(handshake_rtt),
            };
            // Before the route is told of: it is on this network from the start.
            let rebinder = sess.session_manager.local_rebinder();
            let pair = sess.use_toward(peer_cid);
            let foothold = facts.first_hop.map(|hop| rebinder.foothold(hop, pair));
            endpoint.p2p_path.set_attached(facts.path, quality);
            let direct = matches!(facts.path, crate::proto::peer::p2p_path::P2pRoute::Direct);
            let family = citadel_types::proto::Family::of(&facts.hole_punched_addr.send_address);
            endpoint
                .p2p_path
                .move_slot()
                .ipv6()
                .carried(direct.then_some(family));
            if let Some(link) = &facts.volunteer {
                link.live(quic_conn.handle());
            }
            super::sampler::spawn(endpoint.p2p_path.clone(), quic_conn.handle());
            super::follow::spawn(endpoint.p2p_path.clone(), quic_conn.handle(), foothold);
        }
    }

    let going_away = facts.renewal.clone().zip(facts.relay.relay.clone());
    if let (Some((renewal, relay)), Some(endpoint)) = (
        going_away.filter(|_| is_current || how == Attach::Spare),
        endpoint,
    ) {
        super::drain::drain_when_going_away(endpoint.p2p_path.clone(), relay, renewal);
    }

    if let (true, UdpMode::Enabled, Some(cell)) = (is_current, facts.udp_mode, cell) {
        let quic = udp_conn.metered(route_meter);
        // A route through a volunteer carries VPN only on its own channel (`volunteer_vpn`).
        let socket = match facts.volunteer_vpn {
            Some(carrier) => carrier.attach(quic, &cell),
            None => UdpSplittableTypes::Quic(quic),
        };
        T::spawn_udp_socket_loader(
            sess.clone(),
            facts.v_conn,
            socket,
            facts.hole_punched_addr,
            facts.ticket,
            Some(route_id),
            None,
        );
    }

    // Taken now, not when the stream ends: by then the connection's state may be gone. It
    // holds the reason the peer gives on its lane for closing this connection.
    let peer_closing = state_container.peer_closing_of(peer_cid, Some(connection_id));
    drop(state_container);

    sess.session_manager
        .disconnect_tracker()
        .clear_p2p_peer(sess.kernel_ticket.get(), peer_cid);

    // A spare ends unannounced; promoted, it goes on under the notifier the connection has.
    if how != Attach::Spare {
        report_disconnects(DisconnectReport {
            session: sess.clone(),
            session_cid,
            kernel_tx,
            peer_closing,
            signal: p2p_dc_rx,
        });
    }
    carry_stream(CarriedStream {
        session: sess,
        peer_cid,
        route_id,
        connection_id,
        writer: async move {
            // Dropped with the route's task, however that ends: the connection closes with it.
            let _route = quic_conn;
            writer_future.await
        },
        reader: reader_future,
        stopper: stopper_rx,
    });
    Ok(left)
}
