//! Platform-independent UDP session loader.
//!
//! Called from every `PlatformOps::spawn_udp_socket_loader` impl (native QUIC/raw sockets and the
//! WASM WebRTC DataChannel alike): registers the `UdpChannel` with the state container, hands it
//! to the application, and spawns the inbound listener + outbound sealer tasks.

use super::datagram_carriage::DatagramCarriage;
use super::platform_ops::PlatformOps;
use super::udp_internal_interface::{DatagramCitadelSocket, UdpSplittableTypes};
use super::udp_replant;
use crate::error::NetworkError;
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::outbound_sender::{unbounded, OutboundUdpSender};
use crate::proto::packet_crafter::peer_cmd::C2S_IDENTITY_CID;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::{VirtualConnectionType, VirtualTargetType};
use citadel_crypt::ratchets::Ratchet;
use citadel_io::{error, ErrorCode};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use std::sync::atomic::AtomicU64;
use std::sync::Arc;

/// Whether a peer loader built for the route `built_for` may give its channel to a connection
/// whose current route is `current`: only while that route is still the connection's. A loader
/// for a route the connection never took (a duplicate the tie-breaker refused) or has left (one a
/// move or a new connection replaced) would otherwise fulfil the live connection's offer, and its
/// channel would be stamped with that connection's id.
pub(crate) fn may_load(built_for: u64, current: Option<u64>) -> bool {
    current == Some(built_for)
}

/// What carries a peer channel, which decides whether it may be handed to the connection.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[allow(
    variant_size_differences,
    reason = "a 16-byte value passed by copy; boxing would only add an allocation"
)]
pub(crate) enum PeerLoad {
    /// The peer route with this id (`may_load`).
    Route(u64),
    /// A datagram pair, which carries only a connection with no direct route
    /// (`datagram_pair::policy`); `carries_vpn` is the admin's word on VPN over our relay.
    #[cfg_attr(
        target_family = "wasm",
        allow(
            dead_code,
            reason = "only the native `datagram_pair::attach` builds a pair load"
        )
    )]
    Pair { carries_vpn: bool },
}

impl PeerLoad {
    /// Whether the channel goes to a connection whose direct route is `current` now.
    pub(crate) fn admits(self, current: Option<u64>) -> bool {
        match self {
            Self::Route(built_for) => may_load(built_for, current),
            Self::Pair { .. } => crate::proto::peer::datagram_pair::policy::pair_may_carry(current),
        }
    }
}

/// `peer`: what carries a peer channel, which must still be allowed to carry it when the channel
/// is handed over (`PeerLoad::admits`); `None` for the C2S channel.
pub(crate) fn spawn<R: Ratchet, T: PlatformOps>(
    this: CitadelSession<R, T>,
    v_target: VirtualTargetType,
    udp_conn: UdpSplittableTypes,
    addr: TargettedSocketAddr,
    ticket: Ticket,
    peer: Option<PeerLoad>,
    tcp_conn_awaiter: Option<citadel_io::tokio::sync::oneshot::Receiver<()>>,
) {
    let this_weak = this.as_weak();
    std::mem::drop(this);
    let task = async move {
        let (planted, udp_conn) = {
            let this = CitadelSession::upgrade_weak(&this_weak)
                .ok_or_else(|| error!(ErrorCode::UdpHdpSessionGone))?;

            let sess = this;
            let hole_punched_socket = addr.receive_address;

            let local_bind_addr = udp_conn
                .local_addr()
                .map_err(|err| NetworkError::generic(err.to_string()))?;
            let needs_manual_ka = udp_conn.needs_manual_ka();
            let max_datagram_len = udp_conn.max_datagram_len()?;
            let carrier = udp_replant::carrier_of(&udp_conn);
            let carriage = Arc::new(DatagramCarriage::new(carrier, max_datagram_len));
            if let Some(PeerLoad::Pair { carries_vpn }) = peer {
                carriage.set_our_relay_carries_vpn(carries_vpn);
            }
            let dropped = Arc::new(AtomicU64::new(0));

            let (outbound_sender_tx, outbound_sender_rx) = unbounded();
            let udp_sender = OutboundUdpSender::new(
                outbound_sender_tx,
                local_bind_addr,
                hole_punched_socket,
                needs_manual_ka,
                crate::constants::UDP_STREAM_SECURITY_LEVEL,
                carriage.clone(),
                dropped.clone(),
            );
            let backlog = udp_sender.backlog();
            let (stopper_tx, stopper_rx) = citadel_io::tokio::sync::oneshot::channel::<()>();

            let is_server = sess.is_server;
            std::mem::drop(sess);
            if let Some(tcp_conn_awaiter) = tcp_conn_awaiter {
                log::trace!(target: "citadel", "Awaiting tcp conn to finish before creating UDP subsystem ... is_server={is_server}");
                tcp_conn_awaiter
                    .await
                    .map_err(|err| NetworkError::generic(err.to_string()))?;
            }

            let sess = CitadelSession::upgrade_weak(&this_weak)
                .ok_or_else(|| error!(ErrorCode::UdpHdpSessionGone))?;

            let mut carriers = None;
            let accessor = match v_target {
                VirtualConnectionType::LocalGroupServer { session_cid: _ } => {
                    if let Some(origin) = udp_replant::origin_of(&udp_conn) {
                        let (tx, rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
                        let replant = udp_replant::Replant {
                            carriers: tx,
                            origin,
                        };
                        let missed = inner_mut!(sess.c2s_datagram_replants).runs(replant.clone());
                        carriers = Some(rx);
                        for _ in 0..missed {
                            super::c2s_rearm::offer_to(&sess, replant.clone());
                        }
                    }
                    let mut state_container = inner_mut_state!(sess.state_container);
                    state_container.udp_primary_outbound_tx = Some(udp_sender.clone());
                    log::trace!(target: "citadel", "C2S UDP subroutine inserting UDP channel ... (is_server={is_server})");
                    if let Some(channel) = state_container.insert_udp_channel(
                        C2S_IDENTITY_CID,
                        v_target,
                        ticket,
                        udp_sender,
                        stopper_tx,
                    ) {
                        log::trace!(target: "citadel", "C2S UDP subroutine created udp channel ... (is_server={is_server})");
                        if let Some(sender) = state_container
                            .pre_connect_state
                            .udp_channel_oneshot_tx
                            .tx
                            .take()
                        {
                            log::trace!(target: "citadel", "C2S UDP subroutine sending channel to local user ... (is_server={is_server})");
                            sender
                                .send(channel)
                                .map_err(|_| error!(ErrorCode::UdpChannelSendFailed))?;
                            EndpointCryptoAccessor::C2S(sess.state_container.clone())
                        } else {
                            log::error!(target: "citadel", "Tried loading UDP channel, but, the state container had no UDP sender");
                            return Err(error!(ErrorCode::UdpStateContainerNoSender));
                        }
                    } else {
                        log::error!(target: "citadel", "Tried loading UDP channel, but, the state container had an invalid configuration. Make sure TCP is loaded first ...");
                        return Err(error!(ErrorCode::UdpStateContainerInvalidConfig));
                    }
                }
                VirtualConnectionType::LocalGroupPeer {
                    session_cid: _session_cid,
                    peer_cid: target_cid,
                } => {
                    let mut state_container = inner_mut_state!(sess.state_container);
                    let load = peer.ok_or_else(|| error!(ErrorCode::UdpInvalidVirtualTarget))?;
                    let current = state_container
                        .active_virtual_connections
                        .get(&target_cid)
                        .and_then(|vconn| vconn.endpoint_container.as_ref())
                        .and_then(|endpoint| endpoint.direct_p2p_remote.as_ref())
                        .map(|remote| remote.route_id);
                    if !load.admits(current) {
                        log::info!(target: "citadel", "The UDP channel of {load:?} to peer {target_cid} is not loaded: the connection is on {current:?}");
                        return Ok(());
                    }
                    if let Some(channel) = state_container
                        .insert_udp_channel(target_cid, v_target, ticket, udp_sender, stopper_tx)
                    {
                        let first = state_container
                            .peer_kem_states
                            .get_mut(&target_cid)
                            .and_then(|kem| kem.udp_channel_sender.tx.take());
                        if let Some(sender) = first {
                            sender
                                .send(channel)
                                .map_err(|_| error!(ErrorCode::UdpChannelSendFailed))?;
                        } else {
                            // The first UDP channel went with the connection; this one is a
                            // recovery's (`peer::p2p_rearm`), or a resumed link's, whose session
                            // may not be the one its key exchange ran on.
                            super::udp_restored::deliver(&state_container, target_cid, channel)?;
                        }
                        EndpointCryptoAccessor::P2P(target_cid, sess.state_container.clone())
                    } else {
                        log::error!(target: "citadel", "Tried loading UDP channel, but, the state container had an invalid configuration. Make sure TCP is loaded first ...");
                        return Err(error!(ErrorCode::UdpStateContainerInvalidConfig));
                    }
                }
                _ => {
                    return Err(error!(ErrorCode::UdpInvalidVirtualTarget));
                }
            };

            log::trace!(target: "citadel", "Server established UDP Port {local_bind_addr}");
            let planted = udp_replant::Planted {
                session: sess.as_weak(),
                accessor,
                outbound: outbound_sender_rx,
                dropped,
                backlogs: backlog,
                carriage,
                stopper: stopper_rx,
                carriers,
            };
            (planted, udp_conn)
        };

        log::trace!(target: "citadel", "[Q-UDP] Initiated UDP subsystem...");
        udp_replant::drive(planted, udp_conn, addr).await
    };

    let wrapped_task = async move {
        if let Err(err) = task.await {
            log::error!(target: "citadel", "UDP task failed: {err:?}");
        } else {
            log::trace!(target: "citadel", "UDP ended without error");
        }
    };

    spawn!(wrapped_task);
}

#[cfg(test)]
#[path = "udp_session_loader_tests.rs"]
mod tests;
