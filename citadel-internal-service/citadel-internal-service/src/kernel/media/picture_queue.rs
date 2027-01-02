//! The picture of a call that waits to be sent. It is dropped by whole runs of frames, up to the
//! next keyframe, because a frame whose predecessor was dropped cannot be shown. No I/O and no
//! clock are here.

use super::fragments::Fragments;
use super::send_queue::{Frame, Pushed};
use bytes::BytesMut;
use citadel_sdk::prelude::NetworkError;
use std::collections::{HashSet, VecDeque};
use std::time::Duration;
use web_time::Instant;

/// Video that waits longer than this says the link cannot carry what is being encoded.
pub(super) const VIDEO_PATIENCE: Duration = Duration::from_millis(400);

#[derive(Default)]
pub struct PictureQueue {
    waiting: VecDeque<(Instant, Frame)>,
    started: VecDeque<BytesMut>,
    /// Tracks that are dropped until their next keyframe.
    broken: HashSet<u8>,
    /// Those of them whose keyframe is to be asked for again.
    ask_again: HashSet<u8>,
}

impl PictureQueue {
    pub fn push(&mut self, fragments: &mut Fragments, now: Instant, frame: Frame) -> Pushed {
        let track = frame.track;
        if frame.flags.is_keyframe() {
            // Nothing after a keyframe needs what came before it.
            self.waiting.retain(|(_, waiting)| waiting.track != track);
            self.broken.remove(&track);
            self.ask_again.remove(&track);
        } else if self.broken.contains(&track) {
            return match self.ask_again.remove(&track) {
                true => Pushed::Dropped,
                false => Pushed::Skipped,
            };
        } else if self.waited(now, track) > VIDEO_PATIENCE {
            let resumes = frame.resumes;
            let before = self.waiting.len();
            self.waiting.retain(|(_, waiting)| waiting.track != track);
            if resumes {
                self.broken.insert(track);
                return Pushed::Dropped;
            }
            let dropped = (before - self.waiting.len()) as u32;
            fragments.skip(track, dropped);
        }
        self.waiting.push_back((now, frame));
        Pushed::Queued
    }

    /// A keyframe that was asked for may have met no channel, and is asked for once more.
    pub fn new_channel(&mut self) {
        self.ask_again.clone_from(&self.broken);
    }

    fn waited(&self, now: Instant, track: u8) -> Duration {
        let oldest = self.waiting.iter().find(|(_, frame)| frame.track == track);
        oldest.map_or(Duration::ZERO, |(since, _)| now.duration_since(*since))
    }

    /// How long the picture that is next has waited; nothing while one is being sent.
    pub fn oldest(&self, now: Instant) -> Duration {
        let oldest = self.waiting.front();
        oldest.map_or(Duration::ZERO, |(since, _)| now.duration_since(*since))
    }

    pub fn is_empty(&self) -> bool {
        self.started.is_empty() && self.waiting.is_empty()
    }

    pub fn next(&mut self, fragments: &mut Fragments) -> Result<Option<BytesMut>, NetworkError> {
        if self.started.is_empty() {
            if let Some((_, frame)) = self.waiting.pop_front() {
                self.started = fragments.of(frame)?;
            }
        }
        Ok(self.started.pop_front())
    }
}
