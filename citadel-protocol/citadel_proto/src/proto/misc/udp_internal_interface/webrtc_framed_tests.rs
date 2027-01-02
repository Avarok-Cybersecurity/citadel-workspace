//! A WebRTC route's datagrams framed for volunteer relaying, and left alone below the gate.

use bytes::Bytes;
use citadel_io::tokio::sync::mpsc;
use citadel_types::proto::volunteer::frame::{encode_tunnel, CHANNEL_UDP};
use citadel_wire::udp_traversal::webrtc::RtcChannel;
use futures::{SinkExt, StreamExt};
use std::time::Duration;

use super::super::{DatagramCitadelSocket, RtcDatagrams};

const PATIENCE: Duration = Duration::from_secs(5);

/// A channel whose far side the test plays: what the socket sends, and a way to deliver to it.
struct FarSide {
    sent: mpsc::Receiver<Vec<u8>>,
    deliver: mpsc::Sender<Vec<u8>>,
}

fn channel() -> (RtcChannel, FarSide) {
    let (sender, sent) = mpsc::channel(8);
    let (deliver, messages) = mpsc::channel(8);
    (
        RtcChannel {
            paced: sender.clone(),
            sender,
            messages,
        },
        FarSide { sent, deliver },
    )
}

fn tunnel_frame(tid: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    encode_tunnel(tid, payload, &mut out);
    out
}

async fn local(test: impl std::future::Future<Output = ()>) {
    citadel_io::tokio::task::LocalSet::new()
        .run_until(test)
        .await
}

async fn next(rx: &mut mpsc::Receiver<Vec<u8>>) -> Vec<u8> {
    citadel_io::time::timeout(PATIENCE, rx.recv())
        .await
        .expect("in time")
        .expect("open")
}

#[citadel_io::tokio::test]
async fn below_the_gate_a_datagram_crosses_byte_for_byte() {
    local(async {
        let (rtc, mut far) = channel();
        let (mut sink, mut stream) = RtcDatagrams::new(rtc).into_split();
        let payload: &[u8] = &[CHANNEL_UDP, 1, 2, 3];
        sink.send(Bytes::from_static(payload)).await.unwrap();
        assert_eq!(
            next(&mut far.sent).await,
            payload,
            "nothing added on the way out"
        );
        far.deliver.send(payload.to_vec()).await.unwrap();
        let (got, _) = stream.next().await.unwrap().unwrap();
        assert_eq!(&got[..], payload, "nothing removed on the way in");
    })
    .await;
}

#[citadel_io::tokio::test]
async fn at_the_gate_each_datagram_carries_the_udp_channel_byte() {
    local(async {
        let (rtc, mut far) = channel();
        let (tunnels, _tunnel_rx) = mpsc::channel(8);
        let (socket, _leg) = RtcDatagrams::new(rtc).framed(tunnels);
        let (mut sink, _) = socket.into_split();
        sink.send(Bytes::from_static(&[7, 8])).await.unwrap();
        assert_eq!(next(&mut far.sent).await, vec![CHANNEL_UDP, 7, 8]);
    })
    .await;
}

#[citadel_io::tokio::test]
async fn at_the_gate_inbound_datagrams_are_split_by_channel() {
    local(async {
        let (rtc, far) = channel();
        let (tunnels, mut tunnel_rx) = mpsc::channel(8);
        let (socket, _leg) = RtcDatagrams::new(rtc).framed(tunnels);
        let (_, mut stream) = socket.into_split();
        let frame = tunnel_frame(42, &[9, 9]);
        far.deliver.send(vec![5, 0, 0]).await.unwrap();
        far.deliver.send(frame.clone()).await.unwrap();
        far.deliver.send(vec![CHANNEL_UDP, 4, 4]).await.unwrap();
        let (udp, _) = stream.next().await.unwrap().unwrap();
        assert_eq!(
            &udp[..],
            &[4, 4],
            "the UDP channel's payload, its byte removed; the unknown channel dropped"
        );
        let tunnelled = citadel_io::time::timeout(PATIENCE, tunnel_rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            &tunnelled[..],
            &frame[..],
            "a tunnel frame whole, header included"
        );
    })
    .await;
}

#[citadel_io::tokio::test]
async fn the_leg_sends_on_the_same_channel_unchanged() {
    local(async {
        let (rtc, mut far) = channel();
        let (tunnels, _tunnel_rx) = mpsc::channel(8);
        let (_socket, leg) = RtcDatagrams::new(rtc).framed(tunnels);
        let frame = tunnel_frame(3, &[1]);
        leg.try_send(frame.clone()).unwrap();
        assert_eq!(next(&mut far.sent).await, frame);
    })
    .await;
}

#[citadel_io::tokio::test]
async fn a_framed_channel_leaves_room_for_its_byte() {
    local(async {
        let (unframed, _) = channel();
        let (framed, _) = channel();
        let (tunnels, _rx) = mpsc::channel(1);
        let below = RtcDatagrams::new(unframed).max_datagram_len().unwrap();
        let (at, _leg) = RtcDatagrams::new(framed).framed(tunnels);
        assert_eq!(at.max_datagram_len().unwrap(), below - 1);
    })
    .await;
}
