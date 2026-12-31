//! What a line lost once lowers the picture once; a line that goes on losing lowers it on and on.

use super::thin_line_tests::STAYS;
use super::virtual_line::{call, Heard, Line};
use std::time::Duration;

const LATENCIES: [u64; 3] = [5, 20, 80];
const OPEN: Line = Line {
    bits_per_second: 5_000_000,
    ..STAYS
};

fn far(latency: u64, line: Line) -> Heard {
    call(Line {
        latency: Duration::from_millis(latency),
        ..line
    })
}

/// What the window was told from `at` milliseconds on: when, and the kbit/s.
fn told(heard: &Heard, at: u64) -> Vec<(u64, u32)> {
    let told = heard.takes.iter();
    told.map(|(when, takes)| (when.as_millis() as u64, takes / 1_000))
        .filter(|(when, _)| *when >= at)
        .map(|(when, takes)| (when - at, takes))
        .collect()
}

fn lowers_it_once(heard: &Heard, at: u64, what: &str) {
    let before = told(heard, 0).into_iter().rfind(|(when, _)| *when < at);
    let mut told = told(heard, at);
    println!("{what}: {before:?}, {told:?}");
    // It may be told of the growth until then first.
    let lower = |(_, takes): &(u64, u32)| before.is_none_or(|(_, before)| *takes < before);
    told.drain(..told.iter().position(lower).unwrap());
    let (first, later) = told.split_first().unwrap();
    assert!(first.0 < 1_000, "{what}: heard of the loss at once");
    assert!(
        later.iter().all(|(_, takes)| takes >= &first.1),
        "{what}: {told:?}"
    );
}

#[test]
fn one_short_gap_in_a_steady_call_lowers_the_picture_once() {
    const GAPS: [&[(u64, u64)]; 4] = [
        &[(8_000, 100)],
        &[(8_000, 150)],
        &[(8_000, 200)],
        &[(8_000, 300)],
    ];
    for latency in LATENCIES {
        for (stops, loses) in GAPS.iter().flat_map(|stops| [(stops, 0), (stops, 1)]) {
            let heard = far(
                latency,
                Line {
                    stops,
                    loses,
                    ..OPEN
                },
            );
            let what = format!("{} ms, {loses} %, {latency} ms away", stops[0].1);
            lowers_it_once(&heard, 8_000, &what);
        }
    }
}

/// A change of network: a second or two of silence, another channel, and a short gap soon after.
#[test]
fn a_gap_soon_after_a_move_lowers_the_picture_once() {
    for latency in LATENCIES {
        for gone_for in [1_200, 1_600, 1_850] {
            let heard = far(
                latency,
                Line {
                    moves_at: &[8],
                    gone_for: Duration::from_millis(gone_for),
                    stops: &[(11_000, 150)],
                    ..OPEN
                },
            );
            lowers_it_once(&heard, 11_000, &format!("{gone_for} ms, {latency} ms away"));
        }
    }
}

/// How long until the window is told of less than `kbit`.
fn until(heard: &Heard, kbit: u32) -> u64 {
    let told = told(heard, 8_000);
    told.iter()
        .find(|(_, takes)| *takes < kbit)
        .unwrap_or_else(|| panic!("never below {kbit}: {told:?}"))
        .0
}

/// The times are those of a rate that every report of loss lowers, whether or not it is news.
#[test]
fn a_line_that_goes_on_losing_lowers_the_picture_as_fast_as_ever() {
    for (loses, within) in [
        (20, [920, 940, 1_500]),
        (30, [820, 860, 1_420]),
        (60, [620, 780, 720]),
    ] {
        for (latency, within) in LATENCIES.into_iter().zip(within) {
            let then = Some((8, 5_000_000, loses));
            let heard = far(latency, Line { then, ..OPEN });
            let took = until(&heard, 320);
            println!(
                "{loses} %, {latency} ms away: {took} ms, {} ms",
                until(&heard, 60)
            );
            assert!(took <= within, "{loses} %, {latency} ms away: {took} ms");
        }
    }
}

/// Too little for any picture.
#[test]
fn a_line_that_becomes_thin_is_left_to_the_sound() {
    for (latency, within) in LATENCIES.into_iter().zip([660, 670, 910]) {
        let then = Some((8, 200_000, 0));
        let heard = far(latency, Line { then, ..OPEN });
        let took = until(&heard, 40);
        assert!(took <= within, "{latency} ms away: {took} ms");
        assert!(told(&heard, 8_000 + took)
            .iter()
            .all(|(_, takes)| *takes < 40));
        assert!(heard.share() > 0.97, "{latency} ms away: {}", heard.share());
    }
}
