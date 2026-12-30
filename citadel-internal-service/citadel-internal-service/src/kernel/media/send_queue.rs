//! What a call sends next, and what it leaves out when the link is full.
//!
//! Audio goes before video whatever is waiting: a call with poor video is a call, and one with
//! poor audio is not. No I/O and no clock are here.

use super::budget::Budget;
use super::fragments::Fragments;
use super::picture_queue::PictureQueue;
use super::picture_rate::PictureRate;
use super::sent_log::{SentLog, OVERHEAD};
use super::sound_queue::SoundQueue;
use super::untold::BEHIND;
use super::window_rate::WindowRate;
use super::MEDIA_CONFIG;
use bytes::{Bytes, BytesMut};
use citadel_sdk::citadel_media::{wire, ArrivalReport, FrameFlags, TrackKind};
use citadel_sdk::prelude::{DatagramLane, NetworkError};
use std::time::Duration;
use web_time::Instant;

/// The picture leaves this evenly: a keyframe sent at once is a queue the sound waits in.
const PICTURE_BURST: Duration = Duration::from_millis(30);

/// How soon the picture asks again whether the queue on the line is gone.
const LOOK_AGAIN: Duration = Duration::from_millis(20);

/// What a call's sound takes, in bits a second, with what carries it; twice that when it is repeated.
const SOUND_TAKES: u32 = (102 + OVERHEAD as u32) * 8 * 50;
/// How much of the rest is the picture itself, in hundredths: its fragments are carried too.
const PICTURE_SHARE: u32 = 75;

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
    picture: PictureQueue,
    /// Video waited for room the last time there was something to choose.
    was_full: bool,
    sent: SentLog,
    rate: PictureRate,
    /// Everything that is sent pays into it; only the picture waits for it.
    budget: Budget,
    /// The sound is sent twice.
    repeats: bool,
    window: WindowRate,
    /// What the peer is to be told of its own stream.
    report: Option<ArrivalReport>,
}

impl SendQueue {
    pub fn new(epoch: u16) -> Result<Self, NetworkError> {
        Ok(Self {
            fragments: Fragments::new(epoch)?,
            sound: SoundQueue::default(),
            picture: PictureQueue::default(),
            was_full: false,
            sent: SentLog::new(epoch),
            rate: PictureRate::default(),
            budget: Budget::new(0, PICTURE_BURST),
            repeats: false,
            window: WindowRate::default(),
            report: None,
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
            self.repeats = frame.repeat;
            return Ok(match self.sound.push(now, frame) {
                true => Pushed::LateAudio,
                false => Pushed::Queued,
            });
        }
        let pushed = self.picture.push(&mut self.fragments, now, frame);
        if pushed == Pushed::Dropped {
            self.rate.left_out();
        }
        Ok(pushed)
    }

    /// What to send next. Sound has a rate of its own and does not wait for the room the picture
    /// waits for. A copy goes before video only while the link has room: on a full one it would
    /// take the place of what has not been sent once.
    pub fn next(&mut self, now: Instant, room: Room) -> Result<Next, NetworkError> {
        let mut wait = Wait::default();
        if room.paced {
            self.rate.takes();
        }
        if let Some(sound) = self.sound.next(&mut self.fragments, now, room, &mut wait)? {
            return Ok(self.send(now, DatagramLane::Paced, sound));
        }
        if let Some(report) = self.report.take_if(|_| room.paced) {
            let report = wire::encode_control(&report.encode());
            return Ok(Next::Send(DatagramLane::Paced, report[..].into()));
        }
        wait.paced_room |= self.report.is_some();

        let lane = self.rate.lane(now);
        let has_room = match lane {
            DatagramLane::Paced => room.paced,
            DatagramLane::Waits => room.waits,
        };
        let video = !self.picture.is_empty();
        let was_full = std::mem::take(&mut self.was_full);
        if !video || (has_room && !was_full) {
            if let Some(copy) = self.sound.next_copy(now, room, &mut wait) {
                self.budget.spend(copy.len() + OVERHEAD);
                return Ok(Next::Send(DatagramLane::Paced, copy));
            }
        }
        if !video {
            return Ok(Next::Wait(wait));
        }
        if !has_room {
            self.was_full = true;
            match lane {
                DatagramLane::Paced => {
                    self.rate.stalled(now);
                    wait.paced_room = true;
                }
                DatagramLane::Waits => {
                    if self.picture.oldest(now) >= BEHIND {
                        self.rate.behind(now);
                    }
                    wait.room = true;
                }
            }
            return Ok(Next::Wait(wait));
        }
        let due = self.picture_due(now);
        if due > now {
            wait.until = Some(wait.until.map_or(due, |until| until.min(due)));
            return Ok(Next::Wait(wait));
        }
        match self.picture.next(&mut self.fragments)? {
            Some(fragment) => Ok(self.send(now, lane, fragment)),
            None => Ok(Next::Wait(wait)),
        }
    }

    /// `fragment` leaves for the first time.
    fn send(&mut self, now: Instant, lane: DatagramLane, fragment: BytesMut) -> Next {
        self.sent.sent(now, &fragment);
        self.rate.sent(now, fragment.len() + OVERHEAD);
        self.budget.spend(fragment.len() + OVERHEAD);
        Next::Send(lane, fragment)
    }

    fn picture_due(&mut self, now: Instant) -> Instant {
        if self.rate.is_full(now) {
            return now + LOOK_AGAIN;
        }
        let Some(limit) = self.rate.limit(now) else {
            return now;
        };
        self.budget.set_rate(limit);
        self.budget.due(now)
    }

    /// The peer says what came of this stream.
    pub fn told(&mut self, now: Instant, report: &ArrivalReport) {
        if let Some(told) = self.sent.read(now, report) {
            if self.rate.lost_the_line(now, &told) {
                self.new_line(now);
            } else {
                self.rate.told(now, told);
            }
        }
    }

    /// What the line takes of encoded picture, in bits a second, when it is time to say it.
    pub fn picture_rate(&mut self, now: Instant) -> Option<u32> {
        let left = self.rate.found(now)?;
        let left = left.saturating_sub(SOUND_TAKES * (1 + u32::from(self.repeats)));
        self.window.due(now, left / 100 * PICTURE_SHARE)
    }

    /// Another line carries the call: of the last one, what it took counts and what it lost does not.
    pub fn new_line(&mut self, now: Instant) {
        self.sent.new_line();
        self.rate.another_line(now);
        self.window = WindowRate::default();
    }

    /// The transport's round trip, where it tells one.
    pub fn look(&mut self, now: Instant, round_trip: Option<Duration>) {
        self.rate.look(now, round_trip);
    }

    /// `report` goes to the peer with the next fragment there is room for; a newer one replaces it.
    pub fn report(&mut self, report: ArrivalReport) {
        self.report = Some(report);
    }
}

#[cfg(test)]
#[path = "send_queue_tests.rs"]
mod tests;
