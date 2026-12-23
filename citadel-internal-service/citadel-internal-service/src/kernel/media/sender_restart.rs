//! Recognising a peer whose sender started over.
//!
//! A session rebuilt on the peer's side (its WebSocket reconnected, another tab took over its
//! browser's connection, its agent restarted) numbers frames from zero again. This end's jitter
//! buffer still expects the old sequence, so every new frame lies far behind it and is dropped as
//! too old, for as long as the call had already run. Reordering never produces that: a frame is
//! only too old when it is more than the reorder window behind, and a run of them with nothing
//! current between them is a sender that restarted.

use citadel_internal_service_types::{InternalServiceResponse, MediaGapNotification};
use citadel_sdk::citadel_media::{JitterBuffer, PushResult, TrackId};
use tokio::sync::mpsc::UnboundedSender;

/// Consecutive too-old frames on one track that mean the sender restarted: 160 ms of sound.
pub(crate) const SENDER_RESTART_STREAK: u32 = 8;

#[derive(Default)]
pub(crate) struct SenderRestart {
    streaks: Vec<u32>,
}

impl SenderRestart {
    /// True when this push completes a too-old streak; the counts start again afterwards.
    pub(crate) fn observe(&mut self, track: TrackId, pushed: PushResult) -> bool {
        let index = usize::from(track.0);
        if self.streaks.len() <= index {
            self.streaks.resize(index + 1, 0);
        }
        if pushed != PushResult::TooOld {
            self.streaks[index] = 0;
            return false;
        }
        self.streaks[index] += 1;
        if self.streaks[index] < SENDER_RESTART_STREAK {
            return false;
        }
        self.streaks.iter_mut().for_each(|streak| *streak = 0);
        true
    }
}

/// Whether the sender started a new run: the reassembler's epoch lock moved off one it held.
/// Exact where the too-old streak is a guess, so it starts the buffer over at once.
pub(crate) fn epoch_moved(before: Option<u16>, after: Option<u16>) -> bool {
    before.is_some() && after != before
}

/// Starts the buffer over for a restarted sender. Every track that was playing is reported as a
/// gap first: the sender restarted all of them, and a video decoder needs a keyframe to resume.
pub(crate) fn start_over(
    jitter: &mut JitterBuffer,
    cid: u64,
    peer_cid: u64,
    to_client: &UnboundedSender<InternalServiceResponse>,
) {
    for track in 0..=u8::MAX {
        if let Some(next) = jitter.next_expected(TrackId(track)) {
            let gap = MediaGapNotification {
                cid,
                peer_cid,
                track,
                missing_from: next,
                missing_to: next,
                request_id: None,
            };
            let _ = to_client.send(InternalServiceResponse::MediaGapNotification(gap));
        }
    }
    jitter.reset();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_run_of_too_old_frames_is_a_restart() {
        let mut restart = SenderRestart::default();
        for _ in 1..SENDER_RESTART_STREAK {
            assert!(!restart.observe(TrackId(0), PushResult::TooOld));
        }
        assert!(restart.observe(TrackId(0), PushResult::TooOld));
    }

    #[test]
    fn a_current_frame_between_them_is_reordering() {
        let mut restart = SenderRestart::default();
        for _ in 0..SENDER_RESTART_STREAK * 4 {
            assert!(!restart.observe(TrackId(0), PushResult::TooOld));
            assert!(!restart.observe(TrackId(0), PushResult::Buffered));
        }
    }

    #[test]
    fn late_and_duplicate_frames_are_not_a_restart() {
        let mut restart = SenderRestart::default();
        for _ in 0..SENDER_RESTART_STREAK * 2 {
            assert!(!restart.observe(TrackId(1), PushResult::Late));
            assert!(!restart.observe(TrackId(1), PushResult::Duplicate));
        }
    }
}
