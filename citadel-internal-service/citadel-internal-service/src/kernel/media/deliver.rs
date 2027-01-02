//! One inbound frame, from the pump to the window.

use super::lane::{MediaLaneTx, PushOutcome};
use citadel_internal_service_types::{InternalServiceResponse, MediaFrameNotification};
use citadel_sdk::logging::debug;

/// Returns false once the client is gone, which is the pump's signal to stop.
///
/// Frames go on the bounded lane, gaps on the reliable one. A dropped frame
/// costs a sixtieth of a second; a dropped gap leaves the receiver's decoder
/// emitting garbage because it never learned to ask for a keyframe. They travel
/// the same socket and must not share a drop policy.
pub fn send_frame_to_client(
    media_lane: &MediaLaneTx,
    cid: u64,
    peer_cid: u64,
    frame: &citadel_sdk::citadel_media::MediaFrame,
) -> bool {
    let outcome = media_lane.push(InternalServiceResponse::MediaFrameNotification(
        MediaFrameNotification {
            cid,
            peer_cid,
            track: frame.header.track.0,
            kind: frame.header.kind as u8,
            sequence: frame.header.sequence,
            timestamp: frame.header.timestamp,
            flags: frame.header.flags.bits(),
            payload: frame.payload.to_vec(),
            request_id: None,
        },
    ));

    match outcome {
        PushOutcome::Closed => false,
        // Logged once per eviction at debug: this is expected behaviour under
        // congestion, not a fault, and the running total is on the lane for
        // anyone who wants the rate rather than the events.
        PushOutcome::DroppedOldest => {
            debug!(
                target: "citadel",
                "[Media] client behind, evicting oldest frame cid={cid} peer_cid={peer_cid} dropped_total={}",
                media_lane.dropped()
            );
            true
        }
        PushOutcome::Queued => true,
    }
}
