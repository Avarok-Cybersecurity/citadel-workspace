//! The peer's sender restarted mid-call: its session was rebuilt (a WebSocket reconnect, a tab
//! taking over the browser's connection, an agent restart), so its packetizer numbers frames from
//! zero again while this pump's jitter buffer still expects the old sequence. Every new frame is
//! then "too old" and dropped, silently, for as long as the call had already run: one side of the
//! call goes deaf and blind to the other with nothing in any log above debug.
//!
//! A new session runs under a newer epoch, which re-locks exactly (`pump_epoch_tests`). This is
//! the backstop for a run whose epoch is the same as the last one's, as one 2^16 sessions later.

use super::lane::media_lane;
use super::pump::pump_inbound;
use super::tests::unread_reports;
use super::tests::TEST_EPOCH;
use super::MEDIA_CONFIG;
use bytes::BytesMut;
use citadel_internal_service_types::InternalServiceResponse;
use citadel_sdk::citadel_media::{FrameFlags, Packetizer, TrackId, TrackKind};
use citadel_sdk::prelude::SecBuffer;
use futures::channel::mpsc as futures_mpsc;
use std::time::Duration;

/// Well past the 64-frame reorder window, as two seconds of sound are.
const FRAMES_BEFORE_RESTART: u8 = 100;
const RESTARTED: u8 = 0xEE;

pub(super) fn send(
    tx: &futures_mpsc::UnboundedSender<SecBuffer>,
    packetizer: &mut Packetizer,
    track: u8,
    kind: TrackKind,
    mark: u8,
) {
    for fragment in packetizer
        .packetize(
            TrackId(track),
            kind,
            0,
            FrameFlags::NONE,
            vec![mark; 40].into(),
        )
        .expect("packetize")
    {
        let mut buf = BytesMut::new();
        fragment.write_into(&mut buf);
        tx.unbounded_send(SecBuffer::from(buf.to_vec()))
            .expect("send datagram");
    }
}

#[tokio::test]
async fn a_sender_that_restarts_its_sequences_is_heard_again() {
    let (datagram_tx, datagram_rx) = futures_mpsc::unbounded::<SecBuffer>();
    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel();
    let (client_tx, mut client_rx) = tokio::sync::mpsc::unbounded_channel();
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

    let mut before = Packetizer::new(MEDIA_CONFIG, TEST_EPOCH).expect("packetizer");
    for i in 0..FRAMES_BEFORE_RESTART {
        send(&datagram_tx, &mut before, 0, TrackKind::Audio, i);
        send(&datagram_tx, &mut before, 1, TrackKind::Video, i);
        citadel_io::time::sleep(Duration::from_millis(2)).await;
    }
    // The rebuilt session: a new packetizer, numbering from zero again.
    let mut after = Packetizer::new(MEDIA_CONFIG, TEST_EPOCH).expect("packetizer");
    for _ in 0..30 {
        send(&datagram_tx, &mut after, 0, TrackKind::Audio, RESTARTED);
        send(&datagram_tx, &mut after, 1, TrackKind::Video, RESTARTED);
        citadel_io::time::sleep(Duration::from_millis(20)).await;
    }

    let mut heard_again = false;
    while let Ok(Some(InternalServiceResponse::MediaFrameNotification(frame))) =
        citadel_io::time::timeout(Duration::from_millis(500), lane_rx.recv()).await
    {
        if frame.track == 0 && frame.payload.first() == Some(&RESTARTED) {
            heard_again = true;
            break;
        }
    }
    assert!(
        heard_again,
        "the restarted sender's sound never reached the client"
    );

    // A video decoder resuming on a new stream needs a keyframe: the restart is reported as a gap
    // on every track that was playing, which is what makes the client ask for one.
    let mut gap_tracks: Vec<u8> = Vec::new();
    while let Ok(message) = client_rx.try_recv() {
        if let InternalServiceResponse::MediaGapNotification(gap) = message {
            gap_tracks.push(gap.track);
        }
    }
    assert!(
        gap_tracks.contains(&1),
        "no gap was reported on the video track: {gap_tracks:?}"
    );

    shutdown_tx.send(()).expect("pump alive");
    assert!(pump.await.expect("pump join").is_some());
}
