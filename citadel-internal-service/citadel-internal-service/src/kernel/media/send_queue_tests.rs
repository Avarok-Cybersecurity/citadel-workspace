use super::super::picture_queue::VIDEO_PATIENCE;
use super::*;
use crate::kernel::media::sent_log::Told;
use crate::kernel::media::sound_queue::{AUDIO_PATIENCE, COPY_AFTER, COPY_LIFE};
use crate::kernel::media::tests::TEST_EPOCH;
use citadel_sdk::citadel_media::wire::{parse, WireMessage};

const AUDIO: u8 = 0;
const VIDEO: u8 = 1;

const OPEN: Room = Room {
    paced: true,
    waits: true,
};
/// Full for all but what is paced.
const FULL: Room = Room {
    paced: true,
    waits: false,
};

fn ms(ms: u64) -> Duration {
    Duration::from_millis(ms)
}

fn frame(kind: TrackKind, keyframe: bool, bytes: usize) -> Frame {
    Frame {
        track: match kind {
            TrackKind::Audio => AUDIO,
            _ => VIDEO,
        },
        kind,
        timestamp: 0,
        flags: if keyframe {
            FrameFlags::KEYFRAME
        } else {
            FrameFlags::NONE
        },
        payload: vec![0; bytes].into(),
        repeat: false,
        resumes: true,
    }
}

fn audio() -> Frame {
    frame(TrackKind::Audio, false, 80)
}

fn video(keyframe: bool) -> Frame {
    frame(TrackKind::Video, keyframe, 2_500)
}

/// The queue to a peer that has long reported nothing: the transport's room is all there is to go by.
fn untold(now: Instant) -> SendQueue {
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    queue.rate.sent(now - ms(2_000), 0);
    queue
}

/// Track and sequence of everything that may be sent at `now`.
fn drain(queue: &mut SendQueue, now: Instant) -> Vec<(u8, u32)> {
    std::iter::from_fn(|| sent(&queue.next(now, OPEN).unwrap())).collect()
}

fn sent(next: &Next) -> Option<(u8, u32)> {
    let Next::Send(lane, fragment) = next else {
        return None;
    };
    let WireMessage::Fragment { header, .. } = parse(fragment).unwrap() else {
        panic!("a call sends no control message");
    };
    let paced = header.frame.kind == TrackKind::Audio;
    assert_eq!(*lane == DatagramLane::Paced, paced, "sound alone is paced");
    Some((header.frame.track.0, header.frame.sequence))
}

fn nothing() -> Next {
    Next::Wait(Wait::default())
}

/// Sound that is sent twice.
#[path = "copies_tests.rs"]
mod copies;

#[test]
fn audio_overtakes_a_video_frame_that_is_half_sent() {
    let now = Instant::now();
    let mut queue = untold(now);
    queue.push(now, video(true)).unwrap();
    queue.next(now, OPEN).unwrap();
    queue.push(now, audio()).unwrap();
    assert_eq!(drain(&mut queue, now), [(AUDIO, 0), (VIDEO, 0), (VIDEO, 0)]);
}

#[test]
fn a_link_that_falls_behind_gets_a_keyframe_next_and_no_gap() {
    let start = Instant::now();
    let mut queue = untold(start);
    assert_eq!(queue.push(start, video(true)).unwrap(), Pushed::Queued);
    queue.next(start, OPEN).unwrap();
    assert_eq!(queue.push(start, video(false)).unwrap(), Pushed::Queued);
    let late = start + VIDEO_PATIENCE + ms(1);
    assert_eq!(queue.push(late, video(false)).unwrap(), Pushed::Dropped);
    assert_eq!(queue.push(late, video(false)).unwrap(), Pushed::Skipped);
    assert_eq!(queue.push(late, video(true)).unwrap(), Pushed::Queued);
    let sent = drain(&mut queue, late);
    assert_eq!(
        sent,
        [(VIDEO, 0), (VIDEO, 0), (VIDEO, 1), (VIDEO, 1), (VIDEO, 1)]
    );
}

#[test]
fn a_window_that_cannot_be_told_has_its_receiver_see_the_gap() {
    let start = Instant::now();
    let mut queue = untold(start);
    let old = |keyframe| Frame {
        resumes: false,
        ..video(keyframe)
    };
    queue.push(start, old(true)).unwrap();
    queue.push(start, old(false)).unwrap();
    let late = start + VIDEO_PATIENCE + ms(1);
    assert_eq!(queue.push(late, old(false)).unwrap(), Pushed::Queued);
    assert_eq!(drain(&mut queue, late), [(VIDEO, 2); 3]);
}

#[test]
fn audio_that_waited_too_long_is_not_sent() {
    let start = Instant::now();
    let mut queue = untold(start);
    queue.push(start, audio()).unwrap();
    let late = start + AUDIO_PATIENCE + ms(1);
    queue.push(late, audio()).unwrap();
    assert_eq!(drain(&mut queue, late).len(), 1);
}

#[test]
fn a_frame_past_the_limit_is_refused() {
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    let huge = frame(TrackKind::Video, true, MEDIA_CONFIG.max_frame_bytes + 1);
    assert!(queue.push(Instant::now(), huge).is_err());
}

#[test]
fn audio_dropped_as_late_is_said_once_with_the_next_audio() {
    let start = Instant::now();
    let mut queue = untold(start);
    queue.push(start, audio()).unwrap();
    let late = start + AUDIO_PATIENCE + ms(1);
    assert_eq!(queue.next(late, OPEN).unwrap(), nothing());
    assert_eq!(queue.push(late, audio()).unwrap(), Pushed::LateAudio);
    assert_eq!(queue.push(late, audio()).unwrap(), Pushed::Queued);
}

#[test]
fn sound_does_not_wait_for_the_room_the_picture_waits_for() {
    let now = Instant::now();
    let mut queue = untold(now);
    queue.push(now, video(true)).unwrap();
    queue.push(now, audio()).unwrap();
    assert_eq!(sent(&queue.next(now, FULL).unwrap()), Some((AUDIO, 0)));
    assert_eq!(sent(&queue.next(now, FULL).unwrap()), None);
}

#[test]
fn sound_that_no_line_carries_is_kept_no_longer_than_a_listener_waits() {
    let start = Instant::now();
    let mut queue = untold(start);
    let dead = Room {
        paced: false,
        waits: false,
    };
    let every = ms(20);
    for n in 0..500 {
        queue.push(start + every * n, audio()).unwrap();
        assert_eq!(sent(&queue.next(start + every * n, dead).unwrap()), None);
    }
    let kept = drain(&mut queue, start + every * 499).len() as u128;
    assert!(
        kept <= AUDIO_PATIENCE.as_millis() / every.as_millis() + 1,
        "{kept}"
    );
}

#[test]
fn a_flood_of_sound_leaves_at_the_rate_of_sound() {
    let now = Instant::now();
    let mut queue = untold(now);
    for _ in 0..500 {
        queue.push(now, audio()).unwrap();
    }
    let first = drain(&mut queue, now).len();
    let a_moment_later = drain(&mut queue, now + ms(100)).len();
    // A frame is 102 bytes, and 160 kbit/s are 20 of those in a tenth of a second.
    assert!((38..=42).contains(&first), "{first}");
    assert!((18..=22).contains(&a_moment_later), "{a_moment_later}");
}

#[test]
fn a_keyframe_that_fills_the_transport_for_a_moment_is_not_a_full_line() {
    let start = Instant::now();
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    let busy = Room {
        paced: false,
        waits: false,
    };
    for n in 0..20 {
        let now = start + ms(n * 40);
        queue.push(now, video(true)).unwrap();
        assert!(sent(&queue.next(now, busy).unwrap()).is_none());
        queue.next(now + ms(20), OPEN).unwrap();
    }
    assert_eq!(queue.picture_rate(start + ms(800)), None);
}

#[test]
fn a_window_whose_picture_was_left_out_is_told_once_the_line_has_ample_room() {
    let start = Instant::now();
    for left_out in [false, true] {
        let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
        queue.push(start, video(true)).unwrap();
        let late = VIDEO_PATIENCE + ms(u64::from(left_out));
        queue.push(start + late, video(false)).unwrap();
        for n in 1..40 {
            let told = Told {
                sent_at: start,
                took_micros: 0,
                bits_per_second: None,
                sent_bits_per_second: Some(900_000.0),
                anew: false,
                lost: 0.0,
                lost_most: false,
            };
            queue.rate.told(start + late + ms(100) * n, told);
        }
        let said = queue.picture_rate(start + late + ms(3_900));
        assert_eq!(said.is_some(), left_out);
    }
}

#[test]
fn a_picture_the_transport_does_not_take_counts_as_a_queue_of_this_end() {
    let start = Instant::now();
    let mut queue = untold(start);
    queue.push(start, video(true)).unwrap();
    for at in (0..700).step_by(10).map(|at| start + ms(at)) {
        queue.next(at, FULL).unwrap();
        queue.look(at, Some(ms(if at == start { 20 } else { 400 })));
    }
    assert!(queue.rate.limit(start + ms(700)).is_some());
}

/// The rate before and after 60 frames of which nothing was heard for as long, and of which `late`
/// came in the end. `told_after`: how many frames came after them before the path said it changed.
fn after_a_silence(late: u32, told_after: Option<usize>) -> (Option<u32>, Option<u32>) {
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    let mut now = Instant::now();
    let (mut sequence, mut fragments) = (0, 0);
    let mut send = |queue: &mut SendQueue, frames: usize, comes: bool| {
        for _ in 0..frames {
            now += ms(20);
            queue.push(now, audio()).unwrap();
            drain(queue, now);
            sequence += 1;
            if !comes {
                queue.rate.stalled(now);
                fragments += u32::from(sequence <= 50 + late);
                continue;
            }
            fragments += 1;
            let report = ArrivalReport {
                epoch: TEST_EPOCH,
                track: AUDIO,
                sequence: sequence - 1,
                frag_index: 0,
                arrived: sequence * 20_000,
                fragments,
                bytes: fragments * 102,
            };
            queue.told(now, &report);
        }
        now
    };
    let now = send(&mut queue, 50, true);
    let before = queue.rate.limit(now);
    let now = send(&mut queue, 60, false);
    assert!(queue.rate.is_full(now), "it waits while nothing comes");
    if let Some(frames) = told_after {
        let now = send(&mut queue, frames, true);
        queue.new_line(now);
        assert!(!queue.rate.is_full(now), "the picture goes at once");
    }
    let now = send(&mut queue, 50, true);
    (before, queue.rate.limit(now))
}

/// What was lost with a line that is gone says nothing of the next one.
#[test]
fn another_line_begins_with_the_rate_the_last_one_took() {
    // A page's path says so up to a second after its first frames came, and nothing where the next
    // route is of the same kind (call lab run 52718161989).
    for (late, told_after) in [
        (0, Some(0)),
        (0, Some(5)),
        (0, Some(45)),
        (40, Some(45)),
        (0, None),
        (20, None),
    ] {
        let (before, now) = after_a_silence(late, told_after);
        assert!(
            before.is_some() && now >= before,
            "{before:?} became {now:?}: {late} late, told after {told_after:?}"
        );
    }
    // Control: a full line is silent as long, and what it was given comes late.
    let (before, now) = after_a_silence(40, None);
    assert!(now < before, "{before:?} became {now:?}");
}

/// The rate goes back after a silence that most was lost in, also where the line was only overfull:
/// it is to come down again with the next reports that tell of it.
#[test]
fn a_line_that_is_still_overfull_after_a_silence_is_soon_given_less() {
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    let (mut now, mut fragments, mut reports) = (Instant::now(), 0, 0);
    let mut before = None;
    for sequence in 0_u32..150 {
        now += ms(20);
        queue.push(now, audio()).unwrap();
        drain(&mut queue, now);
        let (silent, after) = ((50..110).contains(&sequence), sequence >= 110);
        // Every other one is lost once it is heard again.
        if silent || (after && sequence % 2 == 1) {
            continue;
        }
        fragments += 1;
        if sequence % 5 != 0 && !(after && sequence % 4 == 0) {
            continue;
        }
        let report = ArrivalReport {
            epoch: TEST_EPOCH,
            track: AUDIO,
            sequence,
            frag_index: 0,
            arrived: sequence * 20_000,
            fragments,
            bytes: fragments * 102,
        };
        if !after {
            before = queue.rate.limit(now);
        }
        queue.told(now, &report);
        reports += u32::from(after);
        let rate = queue.rate.limit(now);
        if reports >= 4 {
            assert!(
                rate < before,
                "{before:?} is still {rate:?} after {reports} reports"
            );
        }
    }
    assert!(reports >= 4);
}
