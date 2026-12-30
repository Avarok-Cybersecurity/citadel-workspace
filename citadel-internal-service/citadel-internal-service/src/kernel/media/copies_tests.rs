use super::*;

#[test]
fn copies_follow_a_little_later_and_give_way_to_new_frames() {
    let start = Instant::now();
    let mut queue = untold(start);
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
    let mut queue = untold(start);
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
    let mut queue = untold(now);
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
fn on_a_full_link_a_copy_waits_behind_video() {
    let start = Instant::now();
    let mut queue = untold(start);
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
