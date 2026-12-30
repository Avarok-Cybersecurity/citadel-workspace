//! What is heard and seen over a line of a fixed rate.

use super::virtual_line::{call, Line, LINE_HOLDS};
use std::time::Duration;

const STAYS: Line = Line {
    bits_per_second: 0,
    then: None,
    holds: LINE_HOLDS,
    loses: 0,
    reports: true,
    queue_back: Duration::ZERO,
    moves_at: &[],
    told_of_moves: None,
};

/// `least` pictures a second, on a line of `kbit` that loses nothing of itself.
fn carries_the_sound(kbit: u64, least: f64) {
    let heard = call(Line {
        bits_per_second: kbit * 1_000,
        loses: 0,
        reports: true,
        queue_back: Duration::ZERO,
        ..STAYS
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
        queue_back: Duration::ZERO,
        ..STAYS
    });
    assert!(heard.pictures() > 22.0, "{}", heard.pictures());
}

/// An agent of before the reports.
#[test]
fn an_end_that_reports_nothing_still_gets_the_sound() {
    for (kbit, least) in [(300, 1.0), (600, 6.0), (1_000, 12.0)] {
        let heard = call(Line {
            bits_per_second: kbit * 1_000,
            loses: 0,
            reports: false,
            queue_back: Duration::ZERO,
            ..STAYS
        });
        let (share, half, most) = (heard.share(), heard.late(50), heard.late(95));
        let pictures = heard.pictures();
        println!("untold {kbit} kbit/s: {share:.3}, {half}/{most} ms, {pictures:.1} pictures/s");
        assert!(share >= 0.98, "{share:.3} of the sound at {kbit} kbit/s");
        assert!(most < 250, "{half}/{most} ms at {kbit} kbit/s");
        assert!(
            pictures >= least,
            "{pictures:.1} pictures/s at {kbit} kbit/s"
        );
    }
}

#[test]
fn an_end_that_reports_nothing_gets_the_whole_picture_on_an_open_line() {
    let heard = call(Line {
        bits_per_second: 20_000_000,
        loses: 0,
        reports: false,
        queue_back: Duration::from_millis(400),
        ..STAYS
    });
    assert_eq!(heard.left_out, 0, "its own flood is not a queue of ours");
    assert!(heard.pictures() > 29.9, "{}", heard.pictures());
}

/// What is forgotten with a line that is gone, the sound does not pay for, whether this end is told
/// of the next one at once, late or never.
#[test]
fn a_thin_line_that_is_replaced_again_and_again_keeps_its_sound() {
    for kbit in [300, 600, 1_000] {
        let line = Line {
            bits_per_second: kbit * 1_000,
            ..STAYS
        };
        let stays = call(line).pictures();
        for told_after in [Some(0), Some(100), Some(900), None] {
            let heard = call(Line {
                moves_at: &[8, 14, 20],
                told_of_moves: told_after.map(Duration::from_millis),
                ..line
            });
            let (share, late, pictures) = (heard.share(), heard.late(95), heard.pictures());
            let what = format!("{kbit} kbit/s, told after {told_after:?} ms: {share:.3}, {late} ms, {pictures:.1} pictures/s of {stays:.1}");
            println!("{what}");
            // Three times 0.8 s of 30 s went with the lines.
            assert!(share >= 0.91, "{what}");
            // A line of 1000 kbit/s that nothing replaces has 98 ms: half as much again is a real cost.
            assert!(late < 150, "{what}");
            assert!(pictures >= stays * 0.7, "{what}");
        }
    }
}

/// A line that is overfull may lose all of a moment as well, and is the same one after it. What the
/// rate goes back to then is soon taken from it again.
#[test]
fn a_full_line_that_loses_all_of_a_moment_keeps_its_sound() {
    let bursts = &[4, 7, 10, 13, 16, 19, 22, 25];
    for (kbit, then) in [(1_000, None), (300, None), (3_000, Some(300_000))] {
        let heard = call(Line {
            bits_per_second: kbit * 1_000,
            then,
            holds: Duration::from_millis(50),
            moves_at: bursts,
            ..STAYS
        });
        let (share, half, most) = (heard.share(), heard.late(50), heard.late(95));
        let (overflowed, pictures) = (heard.overflowed, heard.pictures());
        let what = format!("bursts {kbit} kbit/s, then {then:?}: {share:.3}, {half}/{most} ms, {overflowed} too many, {pictures:.1} pictures/s");
        println!("{what}");
        // Eight times 0.8 s of 30 s went whatever was sent: 0.787 is all there is.
        assert!(share >= 0.755, "{what}");
        assert!(most < 150, "{what}");
        // Ten datagrams after each are the first tenth of a second of a picture too large.
        assert!(overflowed <= 80, "{what}");
    }
}
