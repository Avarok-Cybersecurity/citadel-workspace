//! What a pump tells the peer of its stream, and what it takes from the peer.

use super::pump::pump_inbound;
use super::pump_restart_tests::send;
use super::tests::{FakeSink, TEST_EPOCH};
use super::{MediaOutbound, Outgoing, MEDIA_CONFIG};
use citadel_sdk::citadel_media::wire::{encode_control, parse, WireMessage};
use citadel_sdk::citadel_media::{ArrivalReport, FrameFlags, Packetizer, TrackKind};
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

#[tokio::test]
async fn what_the_peer_reports_reaches_the_window_and_what_is_no_report_stops_nothing() {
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
    for _ in 0..12 {
        let sound = Outgoing {
            track: 0,
            kind: TrackKind::Audio as u8,
            timestamp: 0,
            flags: FrameFlags::NONE.bits(),
            payload: vec![1; 80],
            delivery: None,
        };
        outbound.send_frame(sound).unwrap();
        sent.recv().await.unwrap();
    }
    for nonsense in [vec![], vec![5], vec![5; 4_000], vec![255; 22]] {
        let nonsense = encode_control(&nonsense)[..].into();
        datagrams.unbounded_send(nonsense).unwrap();
    }
    assert_eq!(outbound.picture_rate(), None);
    // Two of the twelve came.
    let report = |sequence, fragments| ArrivalReport {
        epoch: TEST_EPOCH,
        track: 0,
        sequence,
        frag_index: 0,
        arrived: 1,
        fragments,
        bytes: fragments * 102,
    };
    let told = tokio::time::timeout(Duration::from_secs(5), async {
        let mut reports = [report(0, 1), report(11, 2)].into_iter().cycle();
        loop {
            let body = reports.next().unwrap().encode();
            let datagram = encode_control(&body)[..].into();
            datagrams.unbounded_send(datagram).unwrap();
            citadel_io::time::sleep(Duration::from_millis(60)).await;
            if let Some(rate) = outbound.picture_rate() {
                return rate;
            }
        }
    });
    assert!(told.await.expect("the line was full") < 400_000);
}
