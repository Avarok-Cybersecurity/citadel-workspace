use std::time::Duration;

use super::*;

const S: fn(u64) -> Duration = Duration::from_secs;
const C: u64 = 3;

#[test]
fn at_most_two_attempts_run_at_once_per_target() {
    let mut l = AttemptLimiter::default();
    assert!(l.begin(C, S(0)));
    assert!(l.begin(C, S(0)));
    assert!(!l.begin(C, S(0)));
    assert!(l.begin(4, S(0)), "another target is separate");
    l.finish(C);
    assert!(l.begin(C, S(1)));
}

#[test]
fn at_most_three_attempts_per_target_in_ten_minutes() {
    let mut l = AttemptLimiter::default();
    for t in 0..3 {
        assert!(l.begin(C, S(t)));
        l.finish(C);
    }
    assert!(!l.begin(C, S(10)));
    assert!(!l.begin(C, ATTEMPT_WINDOW - S(1)));
    assert!(
        l.begin(C, ATTEMPT_WINDOW),
        "the first start left the window"
    );
}

#[test]
fn a_refused_attempt_is_not_counted() {
    let mut l = AttemptLimiter::default();
    l.begin(C, S(0));
    l.begin(C, S(0));
    assert!(!l.begin(C, S(0)));
    assert_eq!(l.in_flight(C), 2);
    l.finish(C);
    l.finish(C);
    l.finish(C);
    assert_eq!(l.in_flight(C), 0, "finish never underflows");
    assert!(l.begin(C, S(1)), "two starts counted, not three");
}
