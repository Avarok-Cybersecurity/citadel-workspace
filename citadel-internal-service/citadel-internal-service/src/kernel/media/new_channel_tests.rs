//! What a call asks of its picture when it moves to another channel.

use super::tests::{FakeSink, TEST_EPOCH};
use super::{MediaOutbound, Outgoing, Pushed};
use bytes::BytesMut;
use citadel_internal_service_types::MediaDelivery;
use citadel_sdk::citadel_media::{FrameFlags, TrackKind};
use citadel_sdk::prelude::{DatagramLane, NetworkError};
use std::time::Duration;

/// Takes nothing, until it ends.
struct Stuck(tokio::sync::watch::Receiver<bool>);

impl super::FragmentSink for Stuck {
    async fn room(&self, _: DatagramLane) -> Result<(), NetworkError> {
        let _ = self.0.clone().wait_for(|ended| *ended).await;
        Err(NetworkError::msg("the channel ended"))
    }

    fn send(&self, _: DatagramLane, _: BytesMut) -> Result<(), NetworkError> {
        Err(NetworkError::msg("the channel ended"))
    }

    fn round_trip(&self) -> Option<Duration> {
        None
    }
}

fn picture(keyframe: bool) -> Outgoing {
    Outgoing {
        track: 1,
        kind: TrackKind::Video as u8,
        timestamp: 0,
        flags: match keyframe {
            true => FrameFlags::KEYFRAME,
            false => FrameFlags::NONE,
        }
        .bits(),
        payload: vec![1; 500],
        delivery: Some(MediaDelivery {
            repeat: false,
            takes_rate: false,
        }),
    }
}

/// A call whose channel took no picture until the window was told so, and then ended.
async fn ended_without_its_picture() -> MediaOutbound {
    let (end, ended) = tokio::sync::watch::channel(false);
    let outbound = MediaOutbound::new(Stuck(ended), TEST_EPOCH).unwrap();
    assert_eq!(outbound.send_frame(picture(true)).unwrap(), Pushed::Queued);
    citadel_io::time::sleep(super::picture_queue::VIDEO_PATIENCE + Duration::from_millis(50)).await;
    let told = outbound.send_frame(picture(false)).unwrap();
    assert_eq!(told, Pushed::Dropped);
    end.send(true).unwrap();
    while outbound.is_sending() {
        citadel_io::time::sleep(Duration::from_millis(5)).await;
    }
    outbound
}

/// The keyframe the window made for the first drop met no channel, and the window is not to wait for
/// the next one it makes anyway.
#[tokio::test]
async fn a_keyframe_that_met_no_channel_is_asked_for_again_on_the_next() {
    let mut outbound = ended_without_its_picture().await;
    assert!(outbound.send_frame(picture(true)).is_err());
    let (tx, mut out) = tokio::sync::mpsc::unbounded_channel();
    outbound.replace_sink(FakeSink(tx));
    let pushed =
        [false, false, true, false].map(|keyframe| outbound.send_frame(picture(keyframe)).unwrap());
    let once = [
        Pushed::Dropped,
        Pushed::Skipped,
        Pushed::Queued,
        Pushed::Queued,
    ];
    assert_eq!(pushed, once);
    let sent = citadel_io::time::timeout(Duration::from_secs(5), out.recv()).await;
    assert!(sent.expect("within the deadline").is_some());
}

#[tokio::test]
async fn a_picture_that_begins_with_a_keyframe_there_asks_for_none() {
    let mut outbound = ended_without_its_picture().await;
    let (tx, _out) = tokio::sync::mpsc::unbounded_channel();
    outbound.replace_sink(FakeSink(tx));
    for keyframe in [true, false, false] {
        assert_eq!(
            outbound.send_frame(picture(keyframe)).unwrap(),
            Pushed::Queued
        );
    }
}
