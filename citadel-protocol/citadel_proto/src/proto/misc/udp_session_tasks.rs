//! The two long-lived tasks behind every UDP subsystem: the inbound datagram listener and the
//! outbound sealer. Platform-independent (native sockets, QUIC datagrams, WebRTC DataChannels).

use crate::constants::UDP_OUTBOUND_DRAIN_BATCH;
use crate::error::NetworkError;
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::misc::datagram_backlog::{Backlogs, DatagramLane};
use crate::proto::misc::datagram_carriage::DatagramCarriage;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::udp_internal_interface::{UdpSink, UdpStream};
use crate::proto::misc::udp_outbound_queue::{Incoming, Pending, Turn};
use crate::proto::outbound_sender::{UdpQueueItem, UnboundedReceiver};
use crate::proto::packet_crafter::udp::craft_udp_packet;
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::{error, ErrorCode};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use futures::{SinkExt, StreamExt};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

pub(crate) async fn listen_udp_port<R: Ratchet, T: PlatformOps, S: UdpStream>(
    this: CitadelSession<R, T>,
    _hole_punched_addr_ip: std::net::IpAddr,
    local_port: u16,
    mut stream: S,
    peer_session_accessor: EndpointCryptoAccessor<R>,
) -> Result<(), NetworkError> {
    use crate::proto::packet::HdpPacket;

    while let Some(res) = stream.next().await {
        match res {
            Ok((packet, remote_peer)) => {
                log::trace!(target: "citadel", "Packet received on port {} has {} bytes (src: {:?})", local_port, packet.len(), remote_peer);
                let packet = HdpPacket::new_recv(packet, remote_peer, local_port);
                this.process_inbound_packet_udp(packet, &peer_session_accessor)?;
            }
            Err(err) => {
                log::warn!(target: "citadel", "UDP Stream error: {err:#?}");
                break;
            }
        }
    }

    log::trace!(target: "citadel", "Ending UDP Port listener on {local_port}");
    Ok(())
}

/// The receipt-side gate, the same rule as the sender's (`OutboundUdpSender::queue`): `stream`'s
/// datagrams, less the VPN-tagged ones `carriage` refuses on arrival, which it counts.
pub(crate) fn admitted<S: UdpStream>(stream: S, carriage: Arc<DatagramCarriage>) -> impl UdpStream {
    stream.filter(move |res| {
        let taken = res
            .as_ref()
            .map_or(true, |(packet, _)| carriage.admits_received(packet));
        std::future::ready(taken)
    })
}

/// Outbound sealer. Queues every payload at once on its lane, each capped (the oldest dropped
/// beyond that: real-time data prefers fresh frames; `dropped` counts them), and gives the sink one
/// datagram at a time, a paced one first whenever the sink takes it. Payloads are sealed
/// `UDP_OUTBOUND_DRAIN_BATCH` per crypto-state borrow.
/// A per-datagram failure (oversized, unsupported level) is logged, counted in `dropped` and
/// skipped; only a dead sink or a closed receiver ends the task. `receiver` is borrowed, so a
/// channel whose link healed goes on with a new sink (`udp_replant`).
pub(crate) async fn udp_outbound_sender<R: Ratchet, S: UdpSink>(
    receiver: &mut UnboundedReceiver<UdpQueueItem>,
    hole_punched_addr: TargettedSocketAddr,
    mut sink: S,
    peer_session_accessor: EndpointCryptoAccessor<R>,
    dropped: Arc<AtomicU64>,
    backlogs: Arc<Backlogs>,
) -> Result<(), NetworkError> {
    let target_cid = peer_session_accessor.get_target_cid();
    let send_addr = hole_punched_addr.send_address;
    let mut pending = Pending::new(dropped, backlogs.clone());
    let mut incoming = Incoming(Some(receiver));

    loop {
        incoming.take_available(&mut pending);
        let lane = match incoming.next_turn(&mut sink, &mut pending).await {
            Turn::Take(lane) => lane,
            Turn::Arrived => continue,
            Turn::Flushed(res) => {
                skip_unsendable(res, &pending.dropped)?;
                continue;
            }
            Turn::Failed(lane, err) => {
                // What the sink failed to send was given to it as sent; the next one waits on.
                log::trace!(target: "citadel", "UDP sink on {lane:?}: {err}");
                skip_unsendable(Err(err), &pending.dropped)?;
                continue;
            }
            Turn::Over => break,
        };
        let queue = pending.lane(lane);
        if queue.sealed.is_empty() {
            let take = queue.payloads.len().min(UDP_OUTBOUND_DRAIN_BATCH);
            peer_session_accessor.borrow_hr(None, |hr, _| {
                for item in queue.payloads.drain(..take) {
                    match craft_udp_packet(hr, item.cmd_aux, item.payload, target_cid, item.level) {
                        Ok(packet) => queue.sealed.push_back(packet.freeze()),
                        Err(err) => {
                            log::warn!(target: "citadel", "Dropping UDP payload: {err}");
                            backlogs.of(lane).done(1);
                        }
                    }
                }
            })?;
        }
        let Some(packet) = queue.sealed.pop_front() else {
            continue;
        };
        log::trace!(target: "citadel", "About to send packet w/len {} | Dest: {:?}", packet.len(), send_addr);
        let sent = match lane {
            DatagramLane::Paced => sink.send_paced(packet),
            DatagramLane::Waits => sink.start_send_unpin(packet),
        };
        pending.unflushed = true;
        backlogs.set_round_trip(sink.round_trip());
        backlogs.of(lane).done(1);
        skip_unsendable(sent, &pending.dropped)?;
    }

    log::trace!(target: "citadel", "Outbound wave sender ending");
    Ok(())
}

/// A datagram that does not fit is left out, and counted; any other failure is the sink's end.
fn skip_unsendable(
    sent: Result<(), NetworkError>,
    dropped: &AtomicU64,
) -> Result<(), NetworkError> {
    match sent {
        Err(err) if err.code() == ErrorCode::UdpDatagramTooLarge => {
            dropped.fetch_add(1, Ordering::Relaxed);
            log::warn!(target: "citadel", "Dropping UDP datagram: {err}");
            Ok(())
        }
        Err(_) => Err(error!(ErrorCode::UdpSinkRecvFailed)),
        Ok(()) => Ok(()),
    }
}

#[cfg(test)]
#[path = "udp_session_tasks_tests.rs"]
mod tests;
