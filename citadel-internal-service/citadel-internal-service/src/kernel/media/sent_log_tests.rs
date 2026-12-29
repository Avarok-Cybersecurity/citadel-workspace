use super::*;
use citadel_sdk::citadel_media::wire::FragmentHeader;
use citadel_sdk::citadel_media::{FrameFlags, FrameHeader, TrackId, TrackKind};

const EPOCH: u16 = 5;
const LEN: u32 = 100;

fn ms(ms: u64) -> Duration {
    Duration::from_millis(ms)
}

fn fragment(sequence: u32) -> Vec<u8> {
    let header = FragmentHeader {
        epoch: EPOCH,
        frame: FrameHeader {
            track: TrackId(0),
            kind: TrackKind::Audio,
            sequence,
            timestamp: 0,
            flags: FrameFlags::NONE,
        },
        total_len: LEN - 22,
        frag_index: 0,
        frag_count: 1,
    };
    let mut bytes = header.encode().to_vec();
    bytes.resize(LEN as usize, 0);
    bytes
}

/// A hundred fragments, one every 20 ms.
fn log(start: Instant) -> SentLog {
    let mut log = SentLog::new(EPOCH);
    for sequence in 0..100 {
        log.sent(start + ms(20) * sequence, &fragment(sequence));
    }
    log
}

/// Of a peer that has everything until `sequence`, which took `took` milliseconds.
fn report(sequence: u32, took: u32) -> ArrivalReport {
    ArrivalReport {
        epoch: EPOCH,
        track: 0,
        sequence,
        frag_index: 0,
        // Its clock is about to wrap.
        arrived: (u32::MAX - 100_000).wrapping_add((sequence * 20 + took) * 1_000),
        fragments: sequence + 1,
        bytes: (sequence + 1) * LEN,
    }
}

#[test]
fn a_report_tells_how_much_longer_a_fragment_took_and_what_came() {
    let start = Instant::now();
    let mut log = log(start);
    let now = start + ms(2_000);
    let first = log.read(now, &report(10, 30)).unwrap();
    assert_eq!(first.sent_at, start + ms(200));
    assert_eq!((first.bits_per_second, first.lost), (None, 0.0));
    let second = log.read(now + ms(100), &report(30, 80)).unwrap();
    assert_eq!(second.took_micros - first.took_micros, 50_000);
    // Twenty in the 400 ms they were sent in, and in the 450 ms they arrived in.
    let bits = f64::from(20 * (LEN + OVERHEAD as u32) * 8);
    assert_eq!(second.sent_bits_per_second, Some(bits / 0.4));
    assert_eq!(second.bits_per_second, Some(bits / 0.45));
    // Twenty of the forty since the first.
    let half = ArrivalReport {
        fragments: 31,
        ..report(50, 80)
    };
    assert_eq!(log.read(now + ms(200), &half).unwrap().lost, 0.5);
}

#[test]
fn a_report_of_nothing_that_was_sent_or_of_the_past_is_not_read() {
    let start = Instant::now();
    let mut log = log(start);
    let now = start + ms(2_000);
    log.read(now, &report(50, 30)).unwrap();
    let later = now + ms(100);
    let other = |change: fn(&mut ArrivalReport)| {
        let mut other = report(60, 30);
        change(&mut other);
        other
    };
    for (what, report) in [
        ("never sent", report(100, 30)),
        ("the same again", report(50, 30)),
        ("an earlier one", report(49, 30)),
        ("another epoch", other(|r| r.epoch += 1)),
        ("another track", other(|r| r.track += 1)),
        ("another fragment", other(|r| r.frag_index += 1)),
    ] {
        assert_eq!(log.read(later, &report), None, "{what}");
    }
    assert!(log.read(later, &report(60, 30)).is_some());
}

#[test]
fn a_flood_of_reports_is_read_at_a_bounded_rate_and_remembered_in_a_bounded_space() {
    let start = Instant::now();
    let mut log = SentLog::new(EPOCH);
    let mut read = 0;
    for n in 0..20_000 {
        let now = start + ms(1) * n;
        log.sent(now, &fragment(n));
        // Its clock does not move.
        let frozen = ArrivalReport {
            arrived: 0,
            ..report(n, 0)
        };
        read += usize::from(log.read(now, &frozen).is_some());
    }
    assert!(read <= 401, "{read}");
    assert!(log.sent.len() <= REMEMBERED && log.read.len() <= REMEMBERED);
}

#[test]
fn a_peer_cannot_claim_more_than_was_sent() {
    let start = Instant::now();
    let mut log = log(start);
    let now = start + ms(2_000);
    log.read(now, &report(10, 30)).unwrap();
    let boast = ArrivalReport {
        fragments: 11 + 1_000,
        bytes: u32::MAX,
        ..report(30, 30)
    };
    let told = log.read(now + ms(100), &boast).unwrap();
    assert_eq!(told.bits_per_second, told.sent_bits_per_second);
    assert_eq!(told.lost, 0.0);
}

#[test]
fn a_peer_that_counts_anew_is_not_compared_with_what_it_counted_before() {
    let start = Instant::now();
    let mut log = log(start);
    let now = start + ms(2_000);
    log.read(now, &report(50, 30)).unwrap();
    let restarted = ArrivalReport {
        arrived: 0,
        fragments: 1,
        bytes: LEN,
        ..report(70, 0)
    };
    let told = log.read(now + ms(100), &restarted).unwrap();
    assert!(told.anew);
    assert_eq!((told.bits_per_second, told.lost), (None, 0.0));
}
