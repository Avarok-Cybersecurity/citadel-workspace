use std::time::Duration;

use super::RequestLimiter;

const S: fn(u64) -> Duration = Duration::from_secs;

#[test]
fn a_requester_gets_its_allowance_per_sliding_minute() {
    let mut l = RequestLimiter::default();
    for t in 0..4 {
        assert!(l.allow(7, 4, S(t)));
    }
    assert!(!l.allow(7, 4, S(30)));
    assert!(
        l.allow(9, 4, S(30)),
        "another requester has its own allowance"
    );
    assert!(
        l.allow(7, 4, S(60)),
        "the first request has left the window"
    );
    assert!(!l.allow(7, 4, S(60)));
}

#[test]
fn a_refused_request_is_not_counted() {
    let mut l = RequestLimiter::default();
    assert!(l.allow(7, 1, S(0)));
    for t in 1..60 {
        assert!(!l.allow(7, 1, S(t)));
    }
    assert!(l.allow(7, 1, S(60)), "refusals did not push the window out");
}

#[test]
fn pruning_forgets_only_quiet_requesters() {
    let mut l = RequestLimiter::default();
    assert!(l.allow(1, 1, S(0)));
    assert!(l.allow(2, 1, S(50)));
    l.prune(S(70));
    assert!(l.allow(1, 1, S(70)));
    assert!(
        !l.allow(2, 1, S(70)),
        "requester 2 was kept, with its request counted"
    );
}
