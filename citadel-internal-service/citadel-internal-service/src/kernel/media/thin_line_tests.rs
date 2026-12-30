//! What is heard and seen over a line of a fixed rate.

use super::virtual_line::{call, Line};
use std::time::Duration;

/// `least` pictures a second, on a line of `kbit` that loses nothing of itself.
fn carries_the_sound(kbit: u64, least: f64) {
    let heard = call(Line {
        bits_per_second: kbit * 1_000,
        loses: 0,
        reports: true,
        queue_back: Duration::ZERO,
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
    });
    assert_eq!(heard.left_out, 0, "its own flood is not a queue of ours");
    assert!(heard.pictures() > 29.9, "{}", heard.pictures());
}
