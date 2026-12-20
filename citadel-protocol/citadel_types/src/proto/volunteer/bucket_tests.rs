use std::time::Duration;

use super::TokenBucket;

const MS: fn(u64) -> Duration = Duration::from_millis;

#[test]
fn a_full_bucket_holds_one_seconds_worth() {
    let mut b = TokenBucket::new(8, MS(0)); // 8 kbit/s = 1000 B/s
    assert_eq!(b.available(MS(0)), 1000);
    assert!(b.take(1000, MS(0)));
    assert!(!b.take(1, MS(0)));
}

#[test]
fn it_refills_at_its_rate_and_never_beyond_full() {
    let mut b = TokenBucket::new(8, MS(0));
    assert!(b.take(1000, MS(0)));
    assert_eq!(b.available(MS(250)), 250);
    assert_eq!(
        b.available(MS(10_000)),
        1000,
        "capped at one second's worth"
    );
}

#[test]
fn a_refused_take_charges_nothing() {
    let mut b = TokenBucket::new(8, MS(0));
    assert!(b.take(600, MS(0)));
    assert!(!b.take(600, MS(0)));
    assert!(b.take(400, MS(0)), "the refused 600 took nothing");
}

#[test]
fn a_clock_that_goes_backwards_refills_nothing() {
    let mut b = TokenBucket::new(8, MS(1000));
    assert!(b.take(1000, MS(1000)));
    assert_eq!(b.available(MS(500)), 0);
    assert_eq!(b.available(MS(1500)), 500);
}
