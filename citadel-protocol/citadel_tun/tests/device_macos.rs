//! `get_from_os()` against a real utun on macOS, for both profiles (macOS has no offload).
//!
//! RUNNER NOTE: opening a utun needs root, so this is `#[ignore]`d. It is meant for a
//! GitHub-hosted macOS runner, which has passwordless sudo (13 §13.6):
//! `sudo -E cargo test -p citadel_tun --test device_macos -- --ignored --test-threads=1`.
//! Never under sudo on the shared Mac.
#![cfg(target_os = "macos")]

mod common;

use citadel_tun::*;
use citadel_vpn::{IfAddr, Packet};
use common::{next_udp_to, udp};
use futures::{SinkExt, StreamExt};
use std::net::{Ipv4Addr, UdpSocket};
use std::time::Duration;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs root to open a utun: a GitHub macOS runner runs it under sudo"]
async fn both_profiles_carry_packets_both_ways_on_a_utun() {
    for (i, profile) in [Performance::Balanced, Performance::MaxThroughput]
        .into_iter()
        .enumerate()
    {
        let i = i as u8 + 1;
        let (me, peer) = (Ipv4Addr::new(10, 96, i, 1), Ipv4Addr::new(10, 96, i, 2));
        let config = OsPackets {
            device: DeviceSource::Open(OpenDevice {
                name: format!("utun{}", 90 + i),
                setup: Setup::Configure {
                    addresses: vec![IfAddr::new(me.into(), 24).unwrap()],
                },
            }),
            mtu: MIN_MTU,
            profile,
            offload: Offload::Off,
        };
        let (mut source, mut sink, guard) = get_from_os(config).unwrap();
        let sock = UdpSocket::bind((me, 0)).unwrap();
        sock.send_to(b"to the tunnel", (peer, 9)).unwrap();
        let got = tokio::time::timeout(Duration::from_secs(5), next_udp_to(&mut source, peer))
            .await
            .unwrap_or_else(|_| panic!("{profile:?}: nothing read"));
        assert_eq!(&got.0[28..], b"to the tunnel");

        sock.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let port = sock.local_addr().unwrap().port();
        let packet = udp(peer, me, 5555, port, b"from the tunnel");
        sink.send(Packet(packet.as_slice().into())).await.unwrap();
        let mut buf = [0u8; 64];
        let (n, _) = sock
            .recv_from(&mut buf)
            .unwrap_or_else(|e| panic!("{profile:?}: {e}"));
        assert_eq!(&buf[..n], b"from the tunnel");

        drop(guard);
        let ended = tokio::time::timeout(Duration::from_secs(5), source.next())
            .await
            .unwrap();
        assert!(
            ended.is_none(),
            "{profile:?}: the source outlived its guard"
        );
    }
}
