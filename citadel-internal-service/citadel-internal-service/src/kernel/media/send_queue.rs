//! What a call sends next, and what it leaves out when the link is full.
//!
//! Audio goes before video whatever is waiting: a call with poor video is a call, and one with
//! poor audio is not. Video is dropped by whole runs of frames, up to the next keyframe, because
//! a frame whose predecessor was dropped cannot be shown. No I/O and no clock are here.

use super::fragments::Fragments;
use super::sound_queue::SoundQueue;
use super::MEDIA_CONFIG;
use bytes::{Bytes, BytesMut};
use citadel_sdk::citadel_media::{FrameFlags, TrackKind};
use citadel_sdk::prelude::{DatagramLane, NetworkError};
use std::collections::{HashSet, VecDeque};
use std::time::Duration;
use web_time::Instant;

/// Video that waits longer than this says the link cannot carry what is being encoded.
const VIDEO_PATIENCE: Duration = Duration::from_millis(400);

/// One encoded frame, as the window gave it.
pub struct Frame {
    pub track: u8,
    pub kind: TrackKind,
    pub timestamp: u32,
    pub flags: FrameFlags,
    pub payload: Bytes,
    /// This peer's link loses datagrams, so audio is sent twice. Video never is: it is most of
    /// what is sent, and twice as much of it is what a full link can least take.
    pub repeat: bool,
    /// The window sends a keyframe when told one is needed. One that does not know how has its
    /// receiver ask instead, which it does once it sees that frames are missing.
    pub resumes: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Pushed {
    Queued,
    /// The link did not keep up and frames of this track were dropped: nothing more of it is
    /// sent until a keyframe comes. Said once each time.
    Dropped,
    /// Part of the run that is being dropped.
    Skipped,
    /// Queued, but audio before it waited past its patience and was dropped: the link does not
    /// keep up. Said once each time.
    LateAudio,
}

/// Which lanes take a fragment now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Room {
    pub paced: bool,
    pub waits: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Next {
    Send(DatagramLane, BytesMut),
    Wait(Wait),
}

/// What there is to wait for; whatever is pushed ends the wait too.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Wait {
    pub until: Option<Instant>,
    pub paced_room: bool,
    pub room: bool,
}

pub struct SendQueue {
    fragments: Fragments,
    sound: SoundQueue,
    video: VecDeque<(Instant, Frame)>,
    video_started: VecDeque<BytesMut>,
    /// Tracks that are dropped until their next keyframe.
    broken: HashSet<u8>,
    /// Video waited for room the last time there was something to choose.
    was_full: bool,
}

impl SendQueue {
    pub fn new(epoch: u16) -> Result<Self, NetworkError> {
        Ok(Self {
            fragments: Fragments::new(epoch)?,
            sound: SoundQueue::default(),
            video: VecDeque::new(),
            video_started: VecDeque::new(),
            broken: HashSet::new(),
            was_full: false,
        })
    }

    pub fn push(&mut self, now: Instant, frame: Frame) -> Result<Pushed, NetworkError> {
        if frame.payload.len() > MEDIA_CONFIG.max_frame_bytes {
            return Err(NetworkError::msg(format!(
                "a frame of {} bytes is past the {} a call may send",
                frame.payload.len(),
                MEDIA_CONFIG.max_frame_bytes
            )));
        }
        if frame.kind == TrackKind::Audio {
            return Ok(match self.sound.push(now, frame) {
                true => Pushed::LateAudio,
                false => Pushed::Queued,
            });
        }
        Ok(self.push_video(now, frame))
    }

    fn push_video(&mut self, now: Instant, frame: Frame) -> Pushed {
        let track = frame.track;
        if frame.flags.is_keyframe() {
            // Nothing after a keyframe needs what came before it.
            self.video.retain(|(_, waiting)| waiting.track != track);
            self.broken.remove(&track);
        } else if self.broken.contains(&track) {
            return Pushed::Skipped;
        } else if self.waited(now, track) > VIDEO_PATIENCE {
            let resumes = frame.resumes;
            let before = self.video.len();
            self.video.retain(|(_, waiting)| waiting.track != track);
            if resumes {
                self.broken.insert(track);
                return Pushed::Dropped;
            }
            let dropped = (before - self.video.len()) as u32;
            self.fragments.skip(track, dropped);
        }
        self.video.push_back((now, frame));
        Pushed::Queued
    }

    fn waited(&self, now: Instant, track: u8) -> Duration {
        let oldest = self.video.iter().find(|(_, frame)| frame.track == track);
        oldest.map_or(Duration::ZERO, |(since, _)| now.duration_since(*since))
    }

    /// What to send next. Sound has a rate of its own and does not wait for the room the picture
    /// waits for. A copy goes before video only while the link has room: on a full one it would
    /// take the place of what has not been sent once.
    pub fn next(&mut self, now: Instant, room: Room) -> Result<Next, NetworkError> {
        let mut wait = Wait::default();
        if let Some(sound) = self.sound.next(&mut self.fragments, now, room, &mut wait)? {
            return Ok(Next::Send(DatagramLane::Paced, sound));
        }
        let video = !self.video_started.is_empty() || !self.video.is_empty();
        let was_full = std::mem::take(&mut self.was_full);
        if !video || (room.waits && !was_full) {
            if let Some(copy) = self.sound.next_copy(now, room, &mut wait) {
                return Ok(Next::Send(DatagramLane::Paced, copy));
            }
        }
        if video && room.waits {
            if let Some(fragment) = self.next_video()? {
                return Ok(Next::Send(DatagramLane::Waits, fragment));
            }
        }
        self.was_full = video;
        wait.room = video;
        Ok(Next::Wait(wait))
    }

    fn next_video(&mut self) -> Result<Option<BytesMut>, NetworkError> {
        if self.video_started.is_empty() {
            if let Some((_, frame)) = self.video.pop_front() {
                self.video_started = self.fragments.of(frame)?;
            }
        }
        Ok(self.video_started.pop_front())
    }
}

#[cfg(test)]
#[path = "send_queue_tests.rs"]
mod tests;
