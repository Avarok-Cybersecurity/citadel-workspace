//! A synthetic PCM stream over `citadel_sdk::media`, shared by the in-page P2P tests.

use bytes::Bytes;
use citadel_sdk::citadel_media::config::MediaConfig;
use citadel_sdk::citadel_media::descriptor::MediaTrackDescriptor;
use citadel_sdk::citadel_media::frame::{FrameFlags, MediaFrame, TrackId, TrackKind};
use citadel_sdk::media::{
    MediaEvent, MediaReceiver, MediaSender, MediaTransportConfig, RECOMMENDED_FRAGMENT_PAYLOAD,
    RECOMMENDED_UDP_PAYLOAD_BUDGET,
};
use citadel_sdk::prelude::NetworkError;

pub const MEDIA_FRAMES: usize = 50;
/// 20 ms of synthetic 48 kHz stereo PCM16 — large enough to fragment at the recommended budget.
const PCM_FRAME_BYTES: usize = 3840;
/// One frame's timestamp step at 48 kHz.
const FRAME_TICKS: usize = 960;

pub fn media_config() -> MediaTransportConfig {
    let cfg = MediaTransportConfig {
        media: MediaConfig {
            max_fragment_payload: RECOMMENDED_FRAGMENT_PAYLOAD,
            max_frame_bytes: 64 * 1024,
            max_reorder_window: 1024,
            jitter_depth_micros: 500_000,
            max_pending_frames: 256,
        },
        send_queue_frames: 256,
        udp_payload_budget: RECOMMENDED_UDP_PAYLOAD_BUDGET,
        udp_wait: std::time::Duration::from_secs(10),
        // Test bound (PCND): generous for a loaded CI runner; an answer comes on receipt
        negotiation: citadel_sdk::citadel_negotiation::NegotiationPolicy {
            proposal_deadline: std::time::Duration::from_secs(30),
            apply_deadline: std::time::Duration::from_secs(30),
            max_apply_attempts: 1,
            udp_retire_grace: None,
        },
    };
    cfg.validate().expect("valid media config");
    cfg
}

pub fn pcm_frame(index: usize) -> Bytes {
    Bytes::from(
        (0..PCM_FRAME_BYTES)
            .map(|i| ((i + index) & 0xFF) as u8)
            .collect::<Vec<u8>>(),
    )
}

/// The index of the frame `frame` carries, from its timestamp.
pub fn index_of(frame: &MediaFrame) -> usize {
    frame.header.timestamp as usize / FRAME_TICKS
}

/// Announces one audio track and streams [`MEDIA_FRAMES`] frames on it, then its end.
pub async fn send_pcm(media_tx: &mut MediaSender) -> Result<(), NetworkError> {
    media_tx
        .announce(&[MediaTrackDescriptor {
            track: TrackId(0),
            kind: TrackKind::Audio,
            clock_rate: 48_000,
            codec: *b"PCM\0",
            channels: 2,
            width: 0,
            height: 0,
            name: "audio".into(),
        }])
        .await?;
    for i in 0..MEDIA_FRAMES {
        let dropped = media_tx
            .send_frame(
                TrackId(0),
                TrackKind::Audio,
                (i * FRAME_TICKS) as u32,
                FrameFlags::KEYFRAME,
                pcm_frame(i),
            )
            .expect("send frame");
        assert_eq!(dropped, 0);
    }
    media_tx.end_of_stream(TrackId(0)).await
}

/// The frames received until the stream's end, and how many were reported missing.
pub async fn receive_pcm(media_rx: &mut MediaReceiver) -> (Vec<MediaFrame>, u32) {
    let (mut frames, mut missing) = (Vec::new(), 0);
    loop {
        match media_rx.next_event().await {
            MediaEvent::Tracks(_) => {}
            MediaEvent::Frame(frame) => frames.push(frame),
            MediaEvent::Gap {
                missing_from,
                missing_to,
                ..
            } => missing += missing_to - missing_from + 1,
            MediaEvent::EndOfStream(_) => return (frames, missing),
            MediaEvent::Closed => panic!("media closed early"),
        }
    }
}
