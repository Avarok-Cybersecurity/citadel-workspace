use std::time::Duration;

use crate::exit_records::*;
use crate::ip::v4_packet;

const DAY: u64 = 24 * 60 * 60;

fn at(day: u64, secs: u64) -> Duration {
    Duration::from_secs(day * DAY + secs)
}

fn records(keep_days: u16) -> ExitRecords {
    ExitRecords::new(keep_days).expect("a positive number of days")
}

#[test]
fn bytes_are_counted_per_member_per_day() {
    let mut r = records(30);
    r.count(7, 1000, at(100, 10));
    r.count(7, 500, at(100, 80_000));
    r.count(8, 40, at(100, 20));
    r.count(7, 1, at(101, 0));
    assert_eq!(r.bytes(7, 100), 1500);
    assert_eq!(r.bytes(8, 100), 40);
    assert_eq!(r.bytes(7, 101), 1);
    assert_eq!(r.bytes(9, 100), 0);
    assert_eq!(
        r.day(100),
        vec![
            MemberDay {
                day: 100,
                member: 7,
                bytes: 1500
            },
            MemberDay {
                day: 100,
                member: 8,
                bytes: 40
            },
        ]
    );
}

#[test]
fn days_past_the_kept_number_are_forgotten() {
    let mut r = records(2);
    r.count(7, 10, at(100, 0));
    r.count(7, 20, at(101, 0));
    r.count(7, 30, at(102, 0));
    assert_eq!(r.bytes(7, 100), 0, "day 100 is past two kept days");
    assert_eq!((r.bytes(7, 101), r.bytes(7, 102)), (20, 30));
}

#[test]
fn zero_kept_days_is_refused() {
    assert!(ExitRecords::new(0).is_none());
}

/// Owner decision 10: an exit records byte counts only. A packet's destination never reaches the
/// records, their debug form, or the line an exit logs.
#[test]
fn no_destination_ever_appears_in_what_an_exit_keeps_or_logs() {
    const DESTINATION: [u8; 4] = [203, 0, 113, 77];
    let mut r = records(30);
    let packet = v4_packet([10, 77, 0, 2], DESTINATION, 600);
    r.count(7, packet.len(), at(100, 5));
    let written = format!(
        "{r:?}\n{}",
        r.day(100)
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("\n")
    );
    assert!(written.contains("600"), "the count is there: {written}");
    for needle in ["203.0.113.77", "203, 0, 113, 77", "cb00714d", "CB00714D"] {
        assert!(!written.contains(needle), "{needle} leaked into: {written}");
    }
    assert_eq!(
        r.day(100)[0].to_string(),
        "VPN exit 1970-04-11: member 7 carried 600 bytes"
    );
}

#[test]
fn the_line_names_the_utc_date_and_nothing_else() {
    let line = |day| {
        MemberDay {
            day,
            member: 7,
            bytes: 9,
        }
        .to_string()
    };
    assert_eq!(line(0), "VPN exit 1970-01-01: member 7 carried 9 bytes");
    assert_eq!(
        line(11_016),
        "VPN exit 2000-02-29: member 7 carried 9 bytes"
    );
    assert_eq!(
        line(20_812),
        "VPN exit 2026-12-25: member 7 carried 9 bytes"
    );
}

#[test]
fn finished_days_are_taken_once_and_today_is_kept() {
    let mut r = records(2);
    r.count(7, 10, at(100, 0));
    r.count(8, 20, at(100, 5));
    r.count(7, 30, at(101, 0));
    let taken = r.take_finished(at(101, 9));
    assert_eq!(
        taken,
        vec![
            MemberDay {
                day: 100,
                member: 7,
                bytes: 10
            },
            MemberDay {
                day: 100,
                member: 8,
                bytes: 20
            },
        ]
    );
    assert!(
        r.take_finished(at(101, 9)).is_empty(),
        "a day is written once"
    );
    assert_eq!(r.bytes(7, 101), 30, "today is not finished");
    assert_eq!(
        r.take_all(),
        vec![MemberDay {
            day: 101,
            member: 7,
            bytes: 30
        }]
    );
    assert!(r.take_all().is_empty());
}

#[test]
fn a_date_reads_back_as_the_day_it_was_written_for() {
    for day in (0..60_000).step_by(1) {
        assert_eq!(Date::read(&Date(day).to_string()), Some(Date(day)));
    }
    for no in [
        "",
        "2026",
        "2026-1-2",
        "2026-02-30",
        "1969-12-31",
        "2026-12-29x",
        "+026-12-29",
    ] {
        assert_eq!(Date::read(no), None, "{no}");
    }
}
