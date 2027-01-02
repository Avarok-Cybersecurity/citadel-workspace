use super::*;
use crate::proto::outbound_sender::unbounded;
use crate::proto::peer::p2p_path::{P2pPathCell, P2pRoute};
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_types::proto::PathKind;
use futures::Sink;
use std::pin::Pin;

type Rx = crate::proto::outbound_sender::UnboundedReceiver<UdpQueueItem>;

fn sender(level: SecurityLevel, max_datagram_len: usize) -> (OutboundUdpSender, Rx) {
    let (tx, rx) = unbounded();
    let addr = SocketAddr::from(([127, 0, 0, 1], 0));
    let sender = OutboundUdpSender::new(
        tx,
        addr,
        addr,
        false,
        level,
        Arc::new(DatagramCarriage::new(
            DatagramCarrier::Punched,
            max_datagram_len,
        )),
        Arc::new(AtomicU64::new(0)),
    );
    (sender, rx)
}

#[test]
fn payload_budget_subtracts_header_and_one_trailer_per_layer() {
    let (mut s, _rx) = sender(SecurityLevel::Standard, 1248);
    assert_eq!(s.max_payload_len(), 1248 - HDP_HEADER_BYTE_LEN - 32);
    s.set_security_level(SecurityLevel::Reinforced);
    assert_eq!(s.max_payload_len(), 1248 - HDP_HEADER_BYTE_LEN - 64);
}

#[test]
fn oversized_payload_is_rejected_before_queueing() {
    let (s, _rx) = sender(SecurityLevel::Standard, 1248);
    let max = s.max_payload_len();
    assert!(s.unbounded_send(BytesMut::zeroed(max)).is_ok());
    let err = s.unbounded_send(BytesMut::zeroed(max + 1)).unwrap_err();
    assert_eq!(err.code(), ErrorCode::UdpDatagramTooLarge);
}

#[citadel_io::tokio::test]
async fn a_keep_alive_is_queued_and_an_empty_backlog_has_room() {
    let (s, mut rx) = sender(SecurityLevel::Standard, 1248);
    s.room().await.unwrap();
    assert!(s.send_keep_alive());
    let sent = rx.recv().await.unwrap();
    assert_eq!(sent.cmd_aux, packet_flags::cmd::aux::udp::KEEP_ALIVE);
    assert_eq!(&sent.payload[..], &KEEP_ALIVE[..]);
}

#[test]
fn the_sink_refuses_an_oversized_datagram_and_queues_the_rest() {
    let (mut s, _rx) = sender(SecurityLevel::Standard, 1248);
    let max = s.max_payload_len();
    let mut s = Pin::new(&mut s);
    assert!(s.as_mut().start_send(BytesMut::zeroed(max)).is_ok());
    let err = s.start_send(BytesMut::zeroed(max + 1)).unwrap_err();
    assert_eq!(err.code(), ErrorCode::UdpDatagramTooLarge);
}

#[test]
fn tiny_transport_budget_saturates_to_zero() {
    assert_eq!(sender(SecurityLevel::Standard, 10).0.max_payload_len(), 0);
}

/// Decision 8: a channel on our relay (a datagram pair) refuses VPN-tagged datagrams unless the
/// admin allowed VPN through our relays; its other datagrams, and VPN on any other carrier, go.
#[test]
fn vpn_datagrams_ride_our_relay_only_when_the_admin_allowed_it() {
    let (tx, mut rx) = unbounded();
    let addr = SocketAddr::from(([127, 0, 0, 1], 0));
    let carriage = Arc::new(DatagramCarriage::new(DatagramCarrier::OurRelay, 1200));
    let s = OutboundUdpSender::new(
        tx,
        addr,
        addr,
        true,
        SecurityLevel::Standard,
        carriage.clone(),
        Arc::new(AtomicU64::new(0)),
    );
    let vpn = packet_flags::cmd::aux::udp::VPN;
    let refused = s
        .queue(DatagramLane::Waits, vpn, BytesMut::zeroed(10))
        .unwrap_err();
    assert_eq!(refused.code(), ErrorCode::UdpVpnPathDenied);
    let turn = VpnPathRefusal::RelayNotAllowed {
        path: PathKind::Turn,
    };
    assert_eq!(s.vpn_refusal(), Some(turn), "a pair follows the Turn rule");
    assert!(rx.try_recv().is_err(), "nothing was queued");
    assert!(
        s.unbounded_send(BytesMut::zeroed(10)).is_ok(),
        "media still goes"
    );
    carriage.set_our_relay_carries_vpn(true);
    assert!(s
        .queue(DatagramLane::Waits, vpn, BytesMut::zeroed(10))
        .is_ok());
    carriage.set_our_relay_carries_vpn(false);
    carriage.moved(DatagramCarrier::Punched, 1200);
    assert!(
        s.queue(DatagramLane::Waits, vpn, BytesMut::zeroed(10))
            .is_ok(),
        "a direct path is not our relay"
    );
}

/// Plan 08 §8.3: a peer channel sends VPN traffic only on a path whose class gate carries it.
/// Without a stamped plan that is the direct path alone; the C2S channel, which has no path of
/// its own, is left to the server's relay gate.
#[test]
fn vpn_datagrams_ride_only_a_path_whose_gate_carries_them() {
    let (s, mut rx) = sender(SecurityLevel::Standard, 1248);
    let vpn = packet_flags::cmd::aux::udp::VPN;
    assert_eq!(
        s.vpn_refusal(),
        None,
        "a C2S channel is gated by the server"
    );
    let path = P2pPathCell::server_relayed();
    s.gate_vpn_by(path.clone());
    let refused = |kind| Some(VpnPathRefusal::RelayNotAllowed { path: kind });
    assert_eq!(s.vpn_refusal(), refused(PathKind::ServerRelay));
    let err = s
        .queue(DatagramLane::Waits, vpn, BytesMut::zeroed(10))
        .unwrap_err();
    assert_eq!(err.code(), ErrorCode::UdpVpnPathDenied);
    path.set(P2pRoute::Turn {
        relayed_both: false,
    });
    assert_eq!(
        s.vpn_refusal(),
        refused(PathKind::Turn),
        "checked per packet"
    );
    assert!(s
        .queue(DatagramLane::Waits, vpn, BytesMut::zeroed(10))
        .is_err());
    assert!(rx.try_recv().is_err(), "nothing was queued");
    assert!(
        s.unbounded_send(BytesMut::zeroed(10)).is_ok(),
        "media still goes"
    );
    path.set(P2pRoute::Direct);
    assert_eq!(s.vpn_refusal(), None);
    assert!(s
        .queue(DatagramLane::Waits, vpn, BytesMut::zeroed(10))
        .is_ok());
}
