use super::*;
use crate::proto::outbound_sender::unbounded;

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
    let (cmd, _, packet) = rx.recv().await.unwrap();
    assert_eq!(cmd, packet_flags::cmd::aux::udp::KEEP_ALIVE);
    assert_eq!(&packet[..], &KEEP_ALIVE[..]);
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
