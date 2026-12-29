//! An exit on a device a helper opened and handed over, as an agent without root runs it.

use crate::common::udp;
use citadel_tun::{adopt_exit, HelperDevice, Performance, MIN_MTU};
use citadel_vpn::{IfAddr, Packet, Serve};
use futures::{SinkExt, StreamExt};
use std::net::{Ipv4Addr, UdpSocket};
use std::time::Duration;

const SOON: Duration = Duration::from_secs(5);

/// Control: hand over a second device's descriptor and nothing arrives.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs CAP_NET_ADMIN: CI's Linux VPN job runs it under sudo"]
async fn an_adopted_exit_device_carries_both_ways() {
    let (gateway, client) = (Ipv4Addr::new(10, 97, 0, 1), Ipv4Addr::new(10, 97, 0, 2));
    let address = IfAddr::new(gateway.into(), 24).unwrap();
    let helper = HelperDevice::open_exit("citunta", MIN_MTU, &address).unwrap();
    let handed = helper.handover().unwrap();
    let (serve, _guard) = adopt_exit(handed, MIN_MTU, Performance::Balanced).unwrap();
    let (mut requests, mut responses) = serve.split();
    let here = UdpSocket::bind((gateway, 0)).unwrap();
    here.set_read_timeout(Some(SOON)).unwrap();
    let port = here.local_addr().unwrap().port();

    let asked = udp(client, gateway, 5555, port, b"a request");
    requests
        .send(Packet(asked.as_slice().into()))
        .await
        .unwrap();
    let mut read = [0u8; 64];
    let (n, from) = here.recv_from(&mut read).unwrap();
    assert_eq!(&read[..n], b"a request");

    here.send_to(b"its answer", from).unwrap();
    let answer = async {
        loop {
            let packet = responses.next().await.unwrap().unwrap();
            // The system may have put packets of its own into the device.
            if packet.0.ends_with(b"its answer") {
                return packet;
            }
        }
    };
    let answer = tokio::time::timeout(SOON, answer).await.unwrap();
    assert_eq!(answer.0[16..20], client.octets());
}
