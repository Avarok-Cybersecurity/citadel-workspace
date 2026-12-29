//! What a pump tells the peer of its stream, and what it takes from the peer.

use super::pump::pump_inbound;
use super::pump_restart_tests::send;
use super::tests::{FakeSink, TEST_EPOCH};
use super::{MediaOutbound, MEDIA_CONFIG};
use citadel_sdk::citadel_media::wire::{parse, WireMessage};
use citadel_sdk::citadel_media::{ArrivalReport, Packetizer, TrackKind};
use citadel_sdk::prelude::SecBuffer;
use futures::channel::mpsc as futures_mpsc;
use std::time::Duration;

const PEERS_EPOCH: u16 = 9;

#[tokio::test]
async fn a_call_that_only_listens_tells_the_peer_what_came() {
    let (sent_tx, mut sent) = tokio::sync::mpsc::unbounded_channel();
    let outbound = MediaOutbound::new(FakeSink(sent_tx), TEST_EPOCH).unwrap();
    let (datagrams, datagram_rx) = futures_mpsc::unbounded::<SecBuffer>();
    let (_stop, stopped) = tokio::sync::oneshot::channel();
    let (client, _client_rx) = tokio::sync::mpsc::unbounded_channel();
    let (lane, _lane_rx) = super::media_lane(super::MEDIA_LANE_CAPACITY);
    crate::rt::spawn(pump_inbound(
        datagram_rx,
        stopped,
        1,
        2,
        client,
        lane,
        outbound.reports(),
    ));
    let mut peer = Packetizer::new(MEDIA_CONFIG, PEERS_EPOCH).unwrap();
    send(&datagrams, &mut peer, 0, TrackKind::Audio, 1);
    let told = tokio::time::timeout(Duration::from_secs(5), sent.recv())
        .await
        .expect("a report")
        .unwrap();
    let Ok(WireMessage::Control(body)) = parse(&told) else {
        panic!("not a control message: {told:?}");
    };
    let report = ArrivalReport::decode(body).unwrap();
    assert_eq!((report.epoch, report.sequence), (PEERS_EPOCH, 0));
    assert_eq!(report.fragments, 1);
}
