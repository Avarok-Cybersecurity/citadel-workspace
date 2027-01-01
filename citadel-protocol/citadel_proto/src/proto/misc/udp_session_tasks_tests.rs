use super::*;
use bytes::BytesMut;
use citadel_io::tokio;

#[test]
fn a_datagram_the_sink_refuses_as_too_large_is_counted_and_skipped() {
    let dropped = AtomicU64::new(0);
    let too_large = Err(error!(ErrorCode::UdpDatagramTooLarge, 2000usize, 1200usize));
    skip_unsendable(too_large, &dropped).expect("an oversized datagram ended the sink");
    assert_eq!(dropped.load(Ordering::Relaxed), 1);
    assert!(skip_unsendable(Err(NetworkError::msg("gone")), &dropped).is_err());
    assert_eq!(dropped.load(Ordering::Relaxed), 1);
}

#[tokio::test]
async fn a_vpn_datagram_this_ends_gate_refuses_is_dropped_on_arrival_and_counted() {
    use crate::proto::misc::datagram_carriage::{DatagramCarriage, DatagramCarrier};
    use crate::proto::packet::packet_flags::cmd::{aux::udp, primary::UDP};
    let carriage = Arc::new(DatagramCarriage::new(DatagramCarrier::OurRelay, 1200));
    let at = std::net::SocketAddr::from(([127, 0, 0, 1], 1));
    let arriving =
        [udp::VPN, udp::STREAM, udp::VPN].map(|aux| Ok((BytesMut::from(&[UDP, aux][..]), at)));
    let taken: Vec<_> = admitted(futures::stream::iter(arriving), carriage.clone())
        .map(|res| res.unwrap().0[1])
        .collect()
        .await;
    assert_eq!(
        taken,
        [udp::STREAM],
        "our relay may not carry VPN here, so none is taken"
    );
    assert_eq!(carriage.refused_received(), 2);
}
