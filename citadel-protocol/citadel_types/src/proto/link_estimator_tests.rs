use super::{LinkEstimator, LinkSample, PathMeasurement};
use std::time::Duration;

const MS: fn(u64) -> Duration = Duration::from_millis;
const S: fn(u64) -> Duration = Duration::from_secs;

fn reading(at: Duration, rtt: u64, sent: u64, lost: u64, bytes: u64) -> LinkSample {
    LinkSample {
        at,
        rtt: Some(MS(rtt)),
        sent_packets: sent,
        lost_packets: lost,
        sent_bytes: bytes,
        cwnd_bytes: None,
    }
}

#[test]
fn nothing_is_known_before_a_reading() {
    let est = LinkEstimator::default();
    assert_eq!(est.measurement(S(5)), PathMeasurement::NONE);
}

/// RFC 6298 §2.2: the first sample sets SRTT = R and RTTVAR = R/2; §2.3 then moves RTTVAR by a
/// quarter of each deviation from the SRTT before it.
#[test]
fn jitter_is_rfc_6298_rttvar() {
    let mut est = LinkEstimator::default();
    est.observe_rtt(S(0), MS(100));
    let m = est.measurement(S(0));
    assert_eq!((m.rtt, m.jitter), (Some(MS(100)), Some(MS(50))));
    est.observe_rtt(S(2), MS(140));
    // RTTVAR = 3/4 * 50 + 1/4 * |100 - 140| = 47.5; SRTT = 7/8 * 100 + 1/8 * 140 = 105.
    let m = est.measurement(S(2));
    assert_eq!(m.jitter, Some(Duration::from_micros(47_500)));
    assert_eq!(m.rtt, Some(MS(105)));
}

#[test]
fn a_steady_path_has_its_jitter_decay() {
    let mut est = LinkEstimator::default();
    for i in 0..64 {
        est.observe_rtt(S(i), MS(40));
    }
    assert!(est.measurement(S(64)).jitter.unwrap() < MS(1));
}

#[test]
fn loss_is_counted_over_the_window_only() {
    let mut est = LinkEstimator::default();
    // 10 % loss early on, then none for longer than the window.
    est.observe(reading(S(0), 30, 0, 0, 0));
    est.observe(reading(S(2), 30, 100, 10, 1_000));
    assert_eq!(est.measurement(S(2)).loss_pct, Some(10.0));
    for i in 2..=20u64 {
        est.observe(reading(S(2 * i), 30, 100 + 100 * i, 10, 1_000 * i));
    }
    let m = est.measurement(S(40));
    assert_eq!(m.loss_pct, Some(0.0), "{m:?}");
    // Negative control: counted from the first reading instead, the early loss would remain.
    assert_ne!(m.loss_pct, Some(10.0 / 2_100.0 * 100.0));
}

#[test]
fn too_few_packets_say_nothing_about_loss() {
    let mut est = LinkEstimator::default();
    est.observe(reading(S(0), 30, 0, 0, 0));
    est.observe(reading(S(2), 30, 5, 1, 100));
    assert_eq!(est.measurement(S(2)).loss_pct, None);
}

#[test]
fn throughput_is_the_peak_rate_capped_by_cwnd_over_srtt() {
    let mut est = LinkEstimator::default();
    est.observe(reading(S(0), 50, 0, 0, 0));
    // 250 kB in 2 s = 1 000 kbps; then 125 kB in 2 s = 500 kbps.
    est.observe(reading(S(2), 50, 200, 0, 250_000));
    est.observe(reading(S(4), 50, 400, 0, 375_000));
    assert_eq!(est.measurement(S(4)).throughput_kbps, Some(1_000));
    // A 5 kB window over a 50 ms round trip allows 800 kbps: the cap wins.
    est.observe(LinkSample {
        cwnd_bytes: Some(5_000),
        ..reading(S(6), 50, 600, 0, 500_000)
    });
    assert_eq!(est.measurement(S(6)).throughput_kbps, Some(800));
}

#[test]
fn counters_that_restart_start_the_window_again() {
    let mut est = LinkEstimator::default();
    est.observe(reading(S(0), 30, 1_000, 500, 10_000));
    est.observe(reading(S(2), 30, 50, 0, 100));
    est.observe(reading(S(4), 30, 150, 0, 200));
    assert_eq!(est.measurement(S(4)).loss_pct, Some(0.0));
}

#[test]
fn the_readings_kept_are_bounded() {
    let mut est = LinkEstimator::default();
    for i in 0..1_000u64 {
        est.observe(reading(MS(i), 30, i * 10, 0, i * 100));
    }
    assert!(est.readings.len() <= LinkEstimator::MAX_READINGS);
    let m = est.measurement(MS(1_000));
    assert_eq!(m.samples, 1_000);
    assert_eq!(m.age, Some(MS(1)));
    assert_eq!(m.measured_for, MS(999));
}
