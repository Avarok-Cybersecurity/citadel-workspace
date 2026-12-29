use super::*;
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
        track: if kind == TrackKind::Audio {
            AUDIO
        } else {
            VIDEO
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

#[test]
fn audio_overtakes_a_video_frame_that_is_half_sent() {
    let now = Instant::now();
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    queue.push(now, video(true)).unwrap();
    queue.next(now, OPEN).unwrap();
    queue.push(now, audio()).unwrap();
    assert_eq!(drain(&mut queue, now), [(AUDIO, 0), (VIDEO, 0), (VIDEO, 0)]);
}

#[test]
fn a_link_that_falls_behind_gets_a_keyframe_next_and_no_gap() {
    let start = Instant::now();
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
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
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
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
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    queue.push(start, audio()).unwrap();
    let late = start + AUDIO_PATIENCE + ms(1);
    queue.push(late, audio()).unwrap();
    assert_eq!(drain(&mut queue, late).len(), 1);
}

#[test]
fn copies_follow_a_little_later_and_give_way_to_new_frames() {
    let start = Instant::now();
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    let twice = || Frame {
        repeat: true,
        ..audio()
    };
    queue.push(start, twice()).unwrap();
    assert_eq!(drain(&mut queue, start), [(AUDIO, 0)]);
    assert_eq!(
        queue.next(start, OPEN).unwrap(),
        Next::Wait(Wait {
            until: Some(start + COPY_AFTER),
            ..Wait::default()
        })
    );
    let later = start + COPY_AFTER;
    queue.push(later, twice()).unwrap();
    assert_eq!(drain(&mut queue, later), [(AUDIO, 1), (AUDIO, 0)]);
    let too_late = later + COPY_AFTER + COPY_LIFE + ms(1);
    assert_eq!(drain(&mut queue, too_late), []);
}

#[test]
fn a_copy_of_audio_goes_before_video() {
    let start = Instant::now();
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    queue
        .push(
            start,
            Frame {
                repeat: true,
                ..audio()
            },
        )
        .unwrap();
    assert_eq!(drain(&mut queue, start), [(AUDIO, 0)]);
    let later = start + COPY_AFTER;
    queue.push(later, video(true)).unwrap();
    assert_eq!(drain(&mut queue, later)[..2], [(AUDIO, 0), (VIDEO, 0)]);
}

#[test]
fn video_is_never_sent_twice() {
    let now = Instant::now();
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    queue
        .push(
            now,
            Frame {
                repeat: true,
                ..video(true)
            },
        )
        .unwrap();
    assert_eq!(drain(&mut queue, now).len(), 3);
    assert_eq!(queue.next(now + COPY_AFTER, OPEN).unwrap(), nothing());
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
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    queue.push(start, audio()).unwrap();
    let late = start + AUDIO_PATIENCE + ms(1);
    assert_eq!(queue.next(late, OPEN).unwrap(), nothing());
    assert_eq!(queue.push(late, audio()).unwrap(), Pushed::LateAudio);
    assert_eq!(queue.push(late, audio()).unwrap(), Pushed::Queued);
}

#[test]
fn on_a_full_link_a_copy_waits_behind_video() {
    let start = Instant::now();
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    let twice = Frame {
        repeat: true,
        ..audio()
    };
    queue.push(start, twice).unwrap();
    assert_eq!(drain(&mut queue, start), [(AUDIO, 0)]);
    let later = start + COPY_AFTER;
    queue.push(later, video(false)).unwrap();
    let full = Wait {
        room: true,
        ..Wait::default()
    };
    assert_eq!(queue.next(later, FULL).unwrap(), Next::Wait(full));
    let first = queue.next(later, OPEN).unwrap();
    assert_eq!(sent(&first), Some((VIDEO, 0)), "video before the copy");
    assert_eq!(
        drain(&mut queue, later)[0],
        (AUDIO, 0),
        "with room again, the copy goes before the rest of the video"
    );
}

#[test]
fn sound_does_not_wait_for_the_room_the_picture_waits_for() {
    let now = Instant::now();
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    queue.push(now, video(true)).unwrap();
    queue.push(now, audio()).unwrap();
    assert_eq!(sent(&queue.next(now, FULL).unwrap()), Some((AUDIO, 0)));
    assert_eq!(sent(&queue.next(now, FULL).unwrap()), None);
}

#[test]
fn sound_that_no_line_carries_is_kept_no_longer_than_a_listener_waits() {
    let start = Instant::now();
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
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
    let mut queue = SendQueue::new(TEST_EPOCH).unwrap();
    for _ in 0..500 {
        queue.push(now, audio()).unwrap();
    }
    let first = drain(&mut queue, now).len();
    let a_moment_later = drain(&mut queue, now + ms(100)).len();
    // A frame is 102 bytes, and 160 kbit/s are 20 of those in a tenth of a second.
    assert!((38..=42).contains(&first), "{first}");
    assert!((18..=22).contains(&a_moment_later), "{a_moment_later}");
}
