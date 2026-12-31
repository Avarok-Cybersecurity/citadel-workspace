//! A call's stream over a line of a fixed rate, reported on by whoever receives it, on a clock of
//! its own.

use super::arrivals::Arrivals;
use super::send_queue::{Frame, Next, Pushed, Room, SendQueue};
use super::sent_log::OVERHEAD;
use super::tests::TEST_EPOCH;
use super::MEDIA_CONFIG;
use bytes::BytesMut;
use citadel_sdk::citadel_media::wire::{parse, WireMessage};
use citadel_sdk::citadel_media::{ArrivalReport, FrameFlags, MediaInstant, Reassembler, TrackKind};
use std::collections::VecDeque;
use std::time::Duration;
use web_time::Instant;

/// What the line holds before it drops.
const LINE_HOLDS: Duration = Duration::from_millis(200);
/// What passes at once when the line was idle, as shapers let it.
const BURST: Duration = Duration::from_millis(400);
const SOUND_EVERY: Duration = Duration::from_millis(20);
const PICTURE_EVERY: Duration = Duration::from_micros(33_333);
/// What a call adds to its own way out for what comes in: the acknowledgements of the transport and
/// the reports. No report counts it.
const GOES_WITH_IT: u64 = 80_000;
/// A camera at its best, 1.2 Mbit/s, whatever becomes of it.
const PICTURE_BYTES: usize = 5_000;
const SECONDS: u64 = 30;
/// How much of a queue on the line a transport makes before it takes no more of what waits.
const IN_FLIGHT: Duration = Duration::from_millis(150);

/// What a line does to a stream.
#[derive(Clone, Copy)]
pub struct Line {
    /// One way, without a queue.
    pub latency: Duration,
    pub bits_per_second: u64,
    /// Of every hundred datagrams.
    pub loses: u32,
    /// Whether the far end tells what arrives.
    pub reports: bool,
    /// What the peer's own stream adds to a round trip after two seconds.
    pub queue_back: Duration,
    /// Seconds into the call when another line takes over, after `gone_for` without one.
    pub moves_at: &'static [u64],
    pub gone_for: Duration,
    /// Whether this end is told of it.
    pub told_of_moves: bool,
    /// Milliseconds into the call when nothing passes, and for how many.
    pub stops: &'static [(u64, u64)],
    /// From this second on it is another: bits a second, and what it loses of every hundred.
    pub then: Option<(u64, u64, u32)>,
}

#[derive(Default)]
pub struct Heard {
    /// How late each sound was, in milliseconds; every one sent has its place.
    sounds: Vec<Option<u128>>,
    pictures: Vec<u32>,
    /// Sounds that were on a line when it went: nothing this end does brings them.
    went_with_a_line: usize,
    /// How long after the sound the picture was seen again, each time a line had taken over.
    pub picture_after_sound: Vec<Duration>,
    /// What the window was told the line takes of the picture, in bits a second, and when.
    pub takes: Vec<(Duration, u32)>,
    /// Datagrams the line had no place for.
    pub overflowed: u32,
    /// Times the picture was left out for lack of room.
    pub left_out: u32,
}

impl Heard {
    pub fn share(&self) -> f64 {
        let heard = self.sounds.iter().flatten().count();
        heard as f64 / (self.sounds.len() - self.went_with_a_line) as f64
    }

    pub fn late(&self, percent: usize) -> u128 {
        let mut late: Vec<_> = self.sounds.iter().flatten().copied().collect();
        late.sort_unstable();
        late[late.len() * percent / 100]
    }

    /// Whole pictures a second.
    pub fn pictures(&self) -> f64 {
        let whole = PICTURE_BYTES.div_ceil(1_000) as u32;
        let whole = self.pictures.iter().filter(|got| **got == whole).count();
        whole as f64 / SECONDS as f64
    }
}

fn frame(kind: TrackKind, keyframe: bool, bytes: usize) -> Frame {
    Frame {
        track: kind as u8,
        kind,
        timestamp: 0,
        flags: match keyframe {
            true => FrameFlags::KEYFRAME,
            false => FrameFlags::NONE,
        },
        payload: vec![0; bytes].into(),
        repeat: false,
        resumes: true,
    }
}

fn is_sound(fragment: &[u8]) -> bool {
    matches!(parse(fragment), Ok(WireMessage::Fragment { header, .. }) if header.frame.kind == TrackKind::Audio)
}

pub fn call(mut line: Line) -> Heard {
    let start = Instant::now();
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    let mut heard = Heard::default();
    let mut arrivals = Arrivals::default();
    let mut reassembler = Reassembler::new(MEDIA_CONFIG).unwrap();
    let mut there: VecDeque<(Instant, BytesMut)> = VecDeque::new();
    let mut back: VecDeque<(Instant, ArrivalReport)> = VecDeque::new();
    // Behind the clock by the burst that may still pass.
    let mut free_at = start.checked_sub(BURST).unwrap();
    let mut given = 0_u32;
    let (mut sounds, mut pictures, mut keyframe) = (0_u32, 0_u32, true);
    let mut said = Vec::new();
    let mut now = start;
    let mut moves = line
        .moves_at
        .iter()
        .map(|at| start + Duration::from_secs(*at));
    let mut next_move = moves.next();
    let mut gone_until = start;
    let mut sound_again = None;
    let mut awaits_sound = false;
    while now < start + Duration::from_secs(SECONDS) {
        while start + SOUND_EVERY * sounds <= now {
            let sound = frame(TrackKind::Audio, false, 80);
            queue.push(now, sound).unwrap();
            said.push(now);
            heard.sounds.push(None);
            sounds += 1;
        }
        let into = now - start;
        if let Some((_, rate, loses)) = line.then.take_if(|then| then.0 <= into.as_secs()) {
            (line.bits_per_second, line.loses) = (rate, loses);
        }
        let stops = |(at, long): &(u64, u64)| (*at..at + long).contains(&(into.as_millis() as u64));
        let stopped = line.stops.iter().any(stops);
        if next_move.is_some_and(|at| at <= now) {
            next_move = moves.next();
            gone_until = now + line.gone_for;
            heard.went_with_a_line += there.drain(..).filter(|(_, sent)| is_sound(sent)).count();
            back.clear();
            free_at = now.checked_sub(BURST).unwrap();
        }
        if gone_until > start && gone_until <= now {
            gone_until = start;
            awaits_sound = true;
            if line.told_of_moves {
                // As a call moves to a new channel: what comes in on it is counted from the start.
                queue.new_line();
                arrivals = Arrivals::default();
            }
        }
        while start + PICTURE_EVERY * pictures <= now {
            let picture = frame(TrackKind::Video, keyframe, PICTURE_BYTES);
            keyframe = queue.push(now, picture).unwrap() == Pushed::Dropped;
            heard.left_out += u32::from(keyframe);
            pictures += 1;
        }
        while there.front().is_some_and(|(at, _)| *at <= now) {
            let (_, fragment) = there.pop_front().unwrap();
            let WireMessage::Fragment { header, .. } = parse(&fragment).unwrap() else {
                continue;
            };
            let clock = MediaInstant::from_micros((now - start).as_micros() as u64 + 7_000_000);
            let outcome = reassembler.push(&fragment, clock);
            let report = arrivals.saw(&outcome, &fragment, clock);
            if let Some(report) = report.filter(|_| line.reports) {
                back.push_back((now + line.latency, report));
            }
            let sequence = header.frame.sequence as usize;
            if header.frame.kind == TrackKind::Audio {
                if std::mem::take(&mut awaits_sound) {
                    sound_again = Some(now);
                }
                // Numbered as they are sent, and none here is left out before that.
                heard.sounds[sequence] = Some((now - said[sequence]).as_millis());
            } else {
                let after = sound_again.take().map(|at| now - at);
                heard.picture_after_sound.extend(after);
                heard
                    .pictures
                    .resize(heard.pictures.len().max(sequence + 1), 0);
                heard.pictures[sequence] += 1;
            }
        }
        while back.front().is_some_and(|(at, _)| *at <= now) {
            queue.told(now, &back.pop_front().unwrap().1);
        }
        // As a transport measures it: there, what waits on the line, and back.
        let waits = free_at.saturating_duration_since(now);
        let peers = match now.duration_since(start) > Duration::from_secs(2) {
            true => line.queue_back,
            false => Duration::ZERO,
        };
        queue.look(now, Some(line.latency * 2 + waits + peers));
        let takes = queue.picture_rate(now).map(|takes| (into, takes));
        heard.takes.extend(takes);
        let mut next = (start + SOUND_EVERY * sounds).min(start + PICTURE_EVERY * pictures);
        loop {
            let room = Room {
                paced: true,
                waits: free_at.saturating_duration_since(now) < IN_FLIGHT,
            };
            match queue.next(now, room).unwrap() {
                Next::Send(_, fragment) => {
                    given += 1;
                    if gone_until > now || stopped {
                        continue;
                    }
                    if free_at.saturating_duration_since(now) > LINE_HOLDS {
                        heard.overflowed += 1;
                        continue;
                    }
                    if given.wrapping_mul(37) % 100 < line.loses {
                        continue;
                    }
                    let bits = (fragment.len() + OVERHEAD) as f64 * 8.0;
                    let takes = Duration::from_secs_f64(
                        bits / (line.bits_per_second - GOES_WITH_IT) as f64,
                    );
                    free_at = free_at.max(now.checked_sub(BURST).unwrap()) + takes;
                    there.push_back((free_at.max(now) + line.latency, fragment));
                }
                Next::Wait(wait) => {
                    next = wait.until.map_or(next, |until| next.min(until));
                    break;
                }
            }
        }
        for at in [there.front().map(|t| t.0), back.front().map(|b| b.0)] {
            next = at.map_or(next, |at| next.min(at));
        }
        now = next.max(now + Duration::from_micros(1));
    }
    // What is still on its way was not lost.
    heard.sounds.truncate(heard.sounds.len() - 20);
    heard
}
