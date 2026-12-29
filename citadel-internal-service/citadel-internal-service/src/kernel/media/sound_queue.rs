//! The sound a call has yet to send, each fragment perhaps twice. No I/O and no clock are here.

use super::budget::Budget;
use super::fragments::Fragments;
use super::send_queue::{Frame, Room, Wait};
use bytes::BytesMut;
use citadel_sdk::prelude::NetworkError;
use std::collections::VecDeque;
use std::time::Duration;
use web_time::Instant;

/// Audio that waited longer than this is dropped: it would only put the call behind.
pub(super) const AUDIO_PATIENCE: Duration = Duration::from_millis(200);
/// The most sound and its copies may take of the link, in bits a second: they do not wait for it to
/// have room. A call's sound twice is half of this.
const SOUND_RATE: u32 = 160_000;
/// A copy follows its original by this much, so one burst of loss does not take both.
pub(super) const COPY_AFTER: Duration = Duration::from_millis(10);
/// Later than this, the receiver has stopped waiting for what a copy replaces.
pub(super) const COPY_LIFE: Duration = Duration::from_millis(60);

pub struct SoundQueue {
    frames: VecDeque<(Instant, Frame)>,
    /// What is left of the frame that has been started, and whether it is sent twice.
    started: (VecDeque<BytesMut>, bool),
    /// By when each may be sent.
    copies: VecDeque<(Instant, BytesMut)>,
    /// Sound was dropped as late since the last frame was pushed.
    late: bool,
    budget: Budget,
}

impl Default for SoundQueue {
    fn default() -> Self {
        Self {
            frames: VecDeque::new(),
            started: (VecDeque::new(), false),
            copies: VecDeque::new(),
            late: false,
            budget: Budget::new(SOUND_RATE, AUDIO_PATIENCE),
        }
    }
}

impl SoundQueue {
    /// Whether sound before it was dropped as late since the last push.
    pub fn push(&mut self, now: Instant, frame: Frame) -> bool {
        self.frames.push_back((now, frame));
        std::mem::take(&mut self.late)
    }

    /// The next fragment of sound, if one may go now.
    pub fn next(
        &mut self,
        fragments: &mut Fragments,
        now: Instant,
        room: Room,
        wait: &mut Wait,
    ) -> Result<Option<BytesMut>, NetworkError> {
        while self
            .frames
            .front()
            .is_some_and(|(since, _)| now.duration_since(*since) > AUDIO_PATIENCE)
        {
            self.frames.pop_front();
            self.late = true;
        }
        if self.frames.is_empty() && self.started.0.is_empty() {
            return Ok(None);
        }
        let due = self.budget.due(now);
        if !room.paced || due > now {
            wait.paced_room = !room.paced;
            wait.until = Some(due).filter(|due| *due > now);
            return Ok(None);
        }
        if self.started.0.is_empty() {
            if let Some((_, frame)) = self.frames.pop_front() {
                let repeat = frame.repeat;
                self.started = (fragments.of(frame)?, repeat);
            }
        }
        let fragment = self.started.0.pop_front();
        if let Some(fragment) = &fragment {
            self.budget.spend(fragment.len());
            if self.started.1 {
                self.copies.push_back((now + COPY_AFTER, fragment.clone()));
            }
        }
        Ok(fragment)
    }

    /// The next copy, if one is due.
    pub fn next_copy(&mut self, now: Instant, room: Room, wait: &mut Wait) -> Option<BytesMut> {
        let budget = self.budget.due(now);
        if room.paced && budget <= now {
            if let Some(copy) = self.due_copy(now) {
                self.budget.spend(copy.len());
                return Some(copy);
            }
        }
        if let Some((due, _)) = self.copies.front() {
            wait.paced_room |= !room.paced;
            let next = (*due).max(budget);
            wait.until =
                Some(wait.until.map_or(next, |until| until.min(next))).filter(|until| *until > now);
        }
        None
    }

    /// The first copy that is due and not yet too old to be of use.
    fn due_copy(&mut self, now: Instant) -> Option<BytesMut> {
        while let Some((due, _)) = self.copies.front() {
            if *due > now {
                return None;
            }
            let expired = now.duration_since(*due) > COPY_LIFE;
            if let Some((_, copy)) = self.copies.pop_front().filter(|_| !expired) {
                return Some(copy);
            }
        }
        None
    }
}
