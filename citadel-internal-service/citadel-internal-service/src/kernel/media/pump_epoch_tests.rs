//! The peer's sender began a new session: its fragments carry a newer epoch, and this pump
//! re-locks on the first of them, not after a streak of dropped frames. Stragglers of the ended
//! session, which would otherwise read as frames far ahead and play over the new one, are dropped
//! before they reach the jitter buffer.

use super::lane::media_lane;
use super::pump::pump_inbound;
use super::pump_restart_tests::send;
use super::sender_restart::SENDER_RESTART_STREAK;
use super::tests::unread_reports;
use super::MEDIA_CONFIG;
use citadel_internal_service_types::InternalServiceResponse;
use citadel_sdk::citadel_media::{Packetizer, TrackId, TrackKind};
use citadel_sdk::prelude::SecBuffer;
use futures::channel::mpsc as futures_mpsc;
use std::time::Duration;

const ENDED: u16 = 4;
const NEW: u16 = 5;
const OLD_MARK: u8 = 0x01;
const NEW_MARK: u8 = 0xEE;
const STRAGGLER: u8 = 0x5A;

/// Every frame payload's first byte that reached the client within `wait`.
async fn heard(lane_rx: &mut super::MediaLaneRx, wait: Duration) -> Vec<u8> {
    let mut marks = Vec::new();
    while let Ok(Some(InternalServiceResponse::MediaFrameNotification(frame))) =
        citadel_io::time::timeout(wait, lane_rx.recv()).await
    {
        marks.extend(frame.payload.first().copied());
    }
    marks
}

#[tokio::test]
async fn a_new_epoch_is_heard_at_once_and_the_ended_one_is_not_heard_again() {
    let (datagram_tx, datagram_rx) = futures_mpsc::unbounded::<SecBuffer>();
    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel();
    let (client_tx, _client_rx) = tokio::sync::mpsc::unbounded_channel();
    let (lane_tx, mut lane_rx) = media_lane(1024);
    let pump = crate::rt::spawn(pump_inbound(
        datagram_rx,
        shutdown_rx,
        1,
        2,
        client_tx,
        lane_tx,
        unread_reports(),
    ));

    let mut ended = Packetizer::new(MEDIA_CONFIG, ENDED).expect("packetizer");
    for _ in 0..100 {
        send(&datagram_tx, &mut ended, 0, TrackKind::Audio, OLD_MARK);
        citadel_io::time::sleep(Duration::from_millis(1)).await;
    }
    let before = heard(&mut lane_rx, Duration::from_millis(200)).await;
    assert!(
        before.contains(&OLD_MARK),
        "the first session was never heard"
    );

    // The new session numbers from zero again. Fewer frames than the streak that would re-lock
    // by sequence alone: only the epoch can make these heard.
    let mut new = Packetizer::new(MEDIA_CONFIG, NEW).expect("packetizer");
    for _ in 0..(SENDER_RESTART_STREAK / 2) {
        send(&datagram_tx, &mut new, 0, TrackKind::Audio, NEW_MARK);
        citadel_io::time::sleep(Duration::from_millis(20)).await;
    }
    // The ended session's last frames arrive late. Numbered as the new session's next ones, as a
    // sender that ran as long would number them, they are what only the epoch tells apart.
    ended.set_next_sequence(TrackId(0), new.next_sequence(TrackId(0)));
    for _ in 0..10 {
        send(&datagram_tx, &mut ended, 0, TrackKind::Audio, STRAGGLER);
    }
    citadel_io::time::sleep(Duration::from_millis(20)).await;
    send(&datagram_tx, &mut new, 0, TrackKind::Audio, NEW_MARK);

    let after = heard(&mut lane_rx, Duration::from_millis(300)).await;
    assert!(
        after.contains(&NEW_MARK),
        "the new session was not heard: {after:?}"
    );
    assert!(
        !after.contains(&STRAGGLER),
        "an ended session's frame was played: {after:?}"
    );

    shutdown_tx.send(()).expect("pump alive");
    assert!(pump.await.expect("pump join").is_some());
}
