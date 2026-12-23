//! What a call sends next, and what it leaves out when the link is full.
//!
//! Audio goes before video whatever is waiting: a call with poor video is a call, and one with
//! poor audio is not. Video is dropped by whole runs of frames, up to the next keyframe, because
//! a frame whose predecessor was dropped cannot be shown. No I/O and no clock are here.

use super::MEDIA_CONFIG;
use bytes::{Bytes, BytesMut};
use citadel_sdk::citadel_media::{FrameFlags, Packetizer, TrackId, TrackKind};
use citadel_sdk::prelude::NetworkError;
use std::collections::{HashSet, VecDeque};
use std::time::Duration;
use web_time::Instant;

/// Audio that waited longer than this is dropped: it would only put the call behind.
const AUDIO_PATIENCE: Duration = Duration::from_millis(200);
/// Video that waits longer than this says the link cannot carry what is being encoded.
const VIDEO_PATIENCE: Duration = Duration::from_millis(400);
/// A copy follows its original by this much, so one burst of loss does not take both.
const COPY_AFTER: Duration = Duration::from_millis(10);
/// Later than this, the receiver has stopped waiting for what a copy replaces.
const COPY_LIFE: Duration = Duration::from_millis(60);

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

/// Whether the link took the last fragment at once, or had to be waited for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Room {
    Open,
    WasFull,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Next {
    Send(BytesMut),
    /// Nothing until then, unless something is pushed.
    At(Instant),
    Empty,
}

pub struct SendQueue {
    packetizer: Packetizer,
    audio: VecDeque<(Instant, Frame)>,
    video: VecDeque<(Instant, Frame)>,
    /// What is left of the audio frame that has been started, and whether it is sent twice.
    audio_started: (VecDeque<BytesMut>, bool),
    video_started: VecDeque<BytesMut>,
    /// By when each may be sent.
    copies: VecDeque<(Instant, BytesMut)>,
    /// Tracks that are dropped until their next keyframe.
    broken: HashSet<u8>,
    /// Audio was dropped as late since the last audio frame was pushed.
    audio_late: bool,
}

impl SendQueue {
    pub fn new(epoch: u16) -> Result<Self, NetworkError> {
        Ok(Self {
            packetizer: Packetizer::new(MEDIA_CONFIG, epoch)
                .map_err(|e| NetworkError::msg(format!("invalid media config: {e:?}")))?,
            audio: VecDeque::new(),
            video: VecDeque::new(),
            audio_started: (VecDeque::new(), false),
            video_started: VecDeque::new(),
            copies: VecDeque::new(),
            broken: HashSet::new(),
            audio_late: false,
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
            self.audio.push_back((now, frame));
            return Ok(match std::mem::take(&mut self.audio_late) {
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
            let id = TrackId(track);
            let next = self.packetizer.next_sequence(id).wrapping_add(dropped);
            self.packetizer.set_next_sequence(id, next);
        }
        self.video.push_back((now, frame));
        Pushed::Queued
    }

    fn waited(&self, now: Instant, track: u8) -> Duration {
        let oldest = self.video.iter().find(|(_, frame)| frame.track == track);
        oldest.map_or(Duration::ZERO, |(since, _)| now.duration_since(*since))
    }

    /// What to send next. A copy goes before video only while the link has room: on a full one
    /// it would take the place of what has not been sent once.
    pub fn next(&mut self, now: Instant, room: Room) -> Result<Next, NetworkError> {
        while self
            .audio
            .front()
            .is_some_and(|(since, _)| now.duration_since(*since) > AUDIO_PATIENCE)
        {
            self.audio.pop_front();
            self.audio_late = true;
        }
        if self.audio_started.0.is_empty() {
            if let Some((_, frame)) = self.audio.pop_front() {
                let repeat = frame.repeat;
                self.audio_started = (self.start(frame)?, repeat);
            }
        }
        if let Some(fragment) = self.audio_started.0.pop_front() {
            if self.audio_started.1 {
                self.copies.push_back((now + COPY_AFTER, fragment.clone()));
            }
            return Ok(Next::Send(fragment));
        }
        // A copy is audio too: it goes before video, or a link full of video would let every copy
        // expire unsent, just when the copies are needed.
        if room == Room::Open {
            if let Some(copy) = self.due_copy(now) {
                return Ok(Next::Send(copy));
            }
        }
        if self.video_started.is_empty() {
            if let Some((_, frame)) = self.video.pop_front() {
                self.video_started = self.start(frame)?;
            }
        }
        if let Some(fragment) = self.video_started.pop_front() {
            return Ok(Next::Send(fragment));
        }
        if let Some(copy) = self.due_copy(now) {
            return Ok(Next::Send(copy));
        }
        Ok(self
            .copies
            .front()
            .map_or(Next::Empty, |(due, _)| Next::At(*due)))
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

    /// Numbered here and not when pushed, so a receiver sees a gap only where the link lost one.
    fn start(&mut self, frame: Frame) -> Result<VecDeque<BytesMut>, NetworkError> {
        let fragments = self
            .packetizer
            .packetize(
                TrackId(frame.track),
                frame.kind,
                frame.timestamp,
                frame.flags,
                frame.payload,
            )
            .map_err(|e| NetworkError::msg(format!("could not packetize frame: {e:?}")))?;
        Ok(fragments
            .map(|fragment| {
                let mut buf = BytesMut::new();
                fragment.write_into(&mut buf);
                buf
            })
            .collect())
    }
}

#[cfg(test)]
#[path = "send_queue_tests.rs"]
mod tests;
