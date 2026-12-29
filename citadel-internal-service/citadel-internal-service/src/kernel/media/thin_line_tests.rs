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

/// One way, without a queue.
const LATENCY: Duration = Duration::from_millis(20);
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
const ROOM: Room = Room {
    paced: true,
    waits: true,
};

/// What a line does to a stream.
#[derive(Clone, Copy)]
struct Line {
    bits_per_second: u64,
    /// Of every hundred datagrams.
    loses: u32,
    /// Whether the far end tells what arrives.
    reports: bool,
}

#[derive(Default)]
struct Heard {
    /// How late each sound was, in milliseconds; every one sent has its place.
    sounds: Vec<Option<u128>>,
    pictures: Vec<u32>,
    /// Datagrams the line had no place for.
    overflowed: u32,
}

impl Heard {
    fn share(&self) -> f64 {
        let heard = self.sounds.iter().flatten().count();
        heard as f64 / self.sounds.len() as f64
    }

    fn late(&self, percent: usize) -> u128 {
        let mut late: Vec<_> = self.sounds.iter().flatten().copied().collect();
        late.sort_unstable();
        late[late.len() * percent / 100]
    }

    /// Whole pictures a second.
    fn pictures(&self) -> f64 {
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

fn call(line: Line) -> Heard {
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
    while now < start + Duration::from_secs(SECONDS) {
        while start + SOUND_EVERY * sounds <= now {
            let sound = frame(TrackKind::Audio, false, 80);
            queue.push(now, sound).unwrap();
            said.push(now);
            heard.sounds.push(None);
            sounds += 1;
        }
        while start + PICTURE_EVERY * pictures <= now {
            let picture = frame(TrackKind::Video, keyframe, PICTURE_BYTES);
            keyframe = queue.push(now, picture).unwrap() == Pushed::Dropped;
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
                back.push_back((now + LATENCY, report));
            }
            let sequence = header.frame.sequence as usize;
            if header.frame.kind == TrackKind::Audio {
                // Numbered as they are sent, and none here is left out before that.
                heard.sounds[sequence] = Some((now - said[sequence]).as_millis());
            } else {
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
        queue.round_trip(now, LATENCY * 2 + waits);
        let mut next = (start + SOUND_EVERY * sounds).min(start + PICTURE_EVERY * pictures);
        loop {
            match queue.next(now, ROOM).unwrap() {
                Next::Send(_, fragment) => {
                    given += 1;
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
                    there.push_back((free_at.max(now) + LATENCY, fragment));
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

/// `least` pictures a second, on a line of `kbit` that loses nothing of itself.
fn carries_the_sound(kbit: u64, least: f64) {
    let heard = call(Line {
        bits_per_second: kbit * 1_000,
        loses: 0,
        reports: true,
    });
    let (share, half, most) = (heard.share(), heard.late(50), heard.late(95));
    let pictures = heard.pictures();
    println!("{kbit} kbit/s: {share:.3} of sound, {half}/{most} ms late, {pictures:.1} pictures/s");
    // Many lost at once are what a transport takes seconds to get over.
    let overflowed = heard.overflowed;
    assert!(overflowed <= 12, "{overflowed} too many at {kbit} kbit/s");
    assert!(share >= 0.98, "{share:.3} of the sound at {kbit} kbit/s");
    assert!(
        half < 150 && most < 250,
        "{half}/{most} ms at {kbit} kbit/s"
    );
    assert!(
        pictures >= least,
        "{pictures:.1} pictures/s at {kbit} kbit/s"
    );
}

#[test]
fn sound_arrives_in_time_and_the_picture_takes_what_is_left() {
    carries_the_sound(300, 1.0);
    carries_the_sound(600, 5.0);
    carries_the_sound(1_000, 11.0);
    carries_the_sound(3_000, 29.0);
}

#[test]
fn a_line_that_loses_a_little_whatever_it_carries_keeps_its_picture() {
    let heard = call(Line {
        bits_per_second: 5_000_000,
        loses: 1,
        reports: true,
    });
    assert!(heard.pictures() > 22.0, "{}", heard.pictures());
}

/// An agent of before the reports: less can be known of its line, so less is promised.
#[test]
fn an_end_that_reports_nothing_still_gets_the_sound() {
    for kbit in [300, 600, 1_000] {
        let heard = call(Line {
            bits_per_second: kbit * 1_000,
            loses: 0,
            reports: false,
        });
        let (share, half, most) = (heard.share(), heard.late(50), heard.late(95));
        let pictures = heard.pictures();
        println!("untold {kbit} kbit/s: {share:.3}, {half}/{most} ms, {pictures:.1} pictures/s");
        assert!(share >= 0.90, "{share:.3} of the sound at {kbit} kbit/s");
    }
}
