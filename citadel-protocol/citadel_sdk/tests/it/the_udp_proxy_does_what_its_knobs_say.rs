//! The laptop's stand-in for the call lab's network (common/link_udp.rs): each knob is seen to act,
//! and to stop acting when it is turned back while datagrams flow.

use crate::common::link_udp::{Knobs, UdpProxy};
use citadel_io::tokio;
use std::time::{Duration, Instant};
use tokio::net::UdpSocket;

struct Echo {
    client: UdpSocket,
    proxy: UdpProxy,
}

async fn echo() -> Echo {
    let server = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let upstream = server.local_addr().unwrap();
    drop(tokio::spawn(async move {
        let mut buf = [0u8; 2_000];
        while let Ok((len, from)) = server.recv_from(&mut buf).await {
            server.send_to(&buf[..len], from).await.unwrap();
        }
    }));
    let proxy = UdpProxy::start(upstream, Knobs::OPEN).await;
    let client = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    client.connect(proxy.addr).await.unwrap();
    Echo { client, proxy }
}

impl Echo {
    /// Sends `count` datagrams of `len` bytes under `knobs`; each answer's round trip.
    async fn round_trips(&self, knobs: Knobs, count: usize, len: usize) -> Vec<Duration> {
        self.proxy.set(knobs);
        let sent = Instant::now();
        for _ in 0..count {
            self.client.send(&vec![0u8; len]).await.unwrap();
        }
        let mut back = Vec::new();
        let mut buf = [0u8; 2_000];
        while let Ok(got) =
            tokio::time::timeout(Duration::from_millis(400), self.client.recv(&mut buf)).await
        {
            got.unwrap();
            back.push(sent.elapsed());
        }
        back
    }
}

#[tokio::test]
async fn udp_off_drops_everything_until_it_is_on_again() {
    let echo = echo().await;
    assert_eq!(echo.round_trips(Knobs::OPEN, 10, 100).await.len(), 10);
    let off = Knobs {
        udp: false,
        ..Knobs::OPEN
    };
    assert_eq!(echo.round_trips(off, 10, 100).await.len(), 0);
    assert_eq!(echo.round_trips(Knobs::OPEN, 10, 100).await.len(), 10);
}

#[tokio::test]
async fn a_packet_over_the_mtu_does_not_cross_and_one_at_it_does() {
    let echo = echo().await;
    let small = Knobs {
        mtu: 1_280,
        ..Knobs::OPEN
    };
    assert_eq!(echo.round_trips(small, 5, 1_280 - 28).await.len(), 5);
    assert_eq!(echo.round_trips(small, 5, 1_300 - 28).await.len(), 0);
    assert_eq!(echo.round_trips(Knobs::OPEN, 5, 1_300 - 28).await.len(), 5);
}

#[tokio::test]
async fn a_tenth_is_lost_each_way() {
    let echo = echo().await;
    let lossy = Knobs {
        loss_pct: 10,
        ..Knobs::OPEN
    };
    // 90 of 100 arrive, and 81 of their answers.
    assert_eq!(echo.round_trips(lossy, 100, 100).await.len(), 81);
}

#[tokio::test]
async fn a_delay_is_paid_both_ways_and_jitter_by_every_second_datagram() {
    let echo = echo().await;
    let slow = Knobs {
        delay: Duration::from_millis(50),
        ..Knobs::OPEN
    };
    let steady = echo.round_trips(slow, 2, 100).await;
    assert!(
        steady.iter().all(|rtt| *rtt >= Duration::from_millis(100)),
        "{steady:?}"
    );
    let uneven = Knobs {
        jitter: Duration::from_millis(60),
        ..slow
    };
    let spread = echo.round_trips(uneven, 2, 100).await;
    assert!(
        spread[1] - spread[0] >= Duration::from_millis(60),
        "{spread:?}"
    );
}

#[tokio::test]
async fn a_rate_limit_queues_a_fifth_of_a_second_and_drops_the_rest() {
    let echo = echo().await;
    // 1,000 bytes with headers are 8 ms at 1 Mbit/s: a burst fits the first 200 ms and little more.
    let narrow = Knobs {
        rate_kbit: Some(1_000),
        ..Knobs::OPEN
    };
    let through = echo.round_trips(narrow, 100, 1_000 - 28).await.len();
    assert!((25..=28).contains(&through), "{through} of 100 got through");
}
