//! What is heard and seen over a line of a fixed rate.

use super::virtual_line::{call, Line};
use std::time::Duration;

pub const STAYS: Line = Line {
    latency: Duration::from_millis(20),
    bits_per_second: 0,
    holds: Duration::from_millis(200),
    loses: 0,
    reports: true,
    queue_back: Duration::ZERO,
    moves_at: &[],
    gone_for: Duration::from_millis(800),
    told_of_moves: true,
    stops: &[],
    then: None,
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

/// What is forgotten with a line that is gone, the sound does not pay for.
#[test]
fn a_thin_line_that_is_replaced_again_and_again_keeps_its_sound() {
    for kbit in [300, 600, 1_000] {
        let moved = |told_of_moves| {
            call(Line {
                bits_per_second: kbit * 1_000,
                moves_at: &[8, 14, 20],
                told_of_moves,
                ..STAYS
            })
        };
        let (anew, kept) = (moved(true), moved(false));
        for (what, heard) in [("anew", &anew), ("kept", &kept)] {
            let (share, late) = (heard.share(), heard.late(95));
            let pictures = heard.pictures();
            println!("{what} {kbit} kbit/s: {share:.3}, {late} ms, {pictures:.1} pictures/s");
        }
        assert!(anew.share() >= kept.share() - 0.002, "{kbit} kbit/s");
        // A line of 1000 kbit/s that nothing replaces has 98 ms: half as much again is a real cost.
        let late = anew.late(95);
        assert!(late < 150, "{kbit} kbit/s: {late} ms");
        assert!(anew.pictures() >= kept.pictures(), "{kbit} kbit/s");
    }
}

/// The report that ends a silence says that the line carries again.
#[test]
fn the_picture_comes_back_with_the_sound_after_a_silence() {
    for (gone_for, latency) in [600, 1_000, 1_400, 1_700, 2_200]
        .into_iter()
        .flat_map(|gone_for| [20, 40, 80].map(|latency| (gone_for, latency)))
    {
        for told_of_moves in [true, false] {
            let heard = call(Line {
                latency: Duration::from_millis(latency),
                bits_per_second: 5_000_000,
                moves_at: &[8, 16],
                gone_for: Duration::from_millis(gone_for),
                told_of_moves,
                ..STAYS
            });
            let after = &heard.picture_after_sound;
            assert_eq!(after.len(), 2);
            // A round trip for the first report, and a picture's turn.
            let most = Duration::from_millis(2 * latency + 100);
            assert!(
                after.iter().all(|after| *after <= most),
                "{gone_for} ms gone, {latency} ms away, told {told_of_moves}: {after:?}"
            );
        }
    }
}
