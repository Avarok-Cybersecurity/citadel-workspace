//! The halves the channel's tasks run on (`drive`), over a real loopback UDP socket pair: a
//! VPN-tagged datagram on a path this end's gate closes never reaches the reader, and is counted.

use std::time::Duration;

use bytes::Bytes;
use citadel_io::tokio;
use citadel_io::tokio::net::UdpSocket;
use futures::{SinkExt, StreamExt};

use super::*;
use crate::proto::misc::udp_internal_interface::RawUdpSocketConnector;
use crate::proto::packet::packet_flags::cmd::{aux::udp, primary::UDP};

#[tokio::test]
async fn a_vpn_datagram_on_a_path_the_gate_closes_never_reaches_the_reader() {
    let (a, b) = (
        UdpSocket::bind("127.0.0.1:0").await.unwrap(),
        UdpSocket::bind("127.0.0.1:0").await.unwrap(),
    );
    let (a_addr, b_addr) = (a.local_addr().unwrap(), b.local_addr().unwrap());
    let sender = UdpSplittableTypes::Raw(RawUdpSocketConnector::new(a, b_addr));
    let receiver = UdpSplittableTypes::Raw(RawUdpSocketConnector::new(b, a_addr));
    // Our relay, the admin's word on VPN over it off: this end's gate closes VPN here.
    let carriage = Arc::new(DatagramCarriage::new(DatagramCarrier::OurRelay, 1200));
    let (mut tx, _) = sender.into_split();
    let (_, mut rx) = split_admitted(receiver, &carriage);
    for aux in [udp::VPN, udp::STREAM] {
        tx.send(Bytes::from(vec![UDP, aux, 0, 0])).await.unwrap();
    }
    let first = tokio::time::timeout(Duration::from_secs(5), rx.next())
        .await
        .unwrap();
    assert_eq!(
        first.unwrap().unwrap().0[1],
        udp::STREAM,
        "the VPN datagram never reached it"
    );
    assert_eq!(carriage.refused_received(), 1);
}
