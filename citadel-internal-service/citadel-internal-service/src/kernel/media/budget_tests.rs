use super::*;

const SAVED: Duration = Duration::from_millis(200);

/// How many bytes go in `seconds` when a datagram of `len` is always there to send.
fn sent(rate: u32, len: usize, seconds: u64) -> usize {
    let start = Instant::now();
    let mut budget = Budget::new(rate, SAVED);
    let (mut now, mut bytes) = (start, 0);
    while now < start + Duration::from_secs(seconds) {
        let due = budget.due(now);
        if due > now {
            now = due;
            continue;
        }
        budget.spend(len);
        bytes += len;
    }
    bytes
}

#[test]
fn no_more_goes_than_the_rate_and_one_burst() {
    for len in [100, 1_000] {
        let bytes = sent(80_000, len, 10);
        // Ten thousand bytes a second for ten seconds, and a fifth of a second saved up.
        assert!(
            (99_000..=102_000 + len).contains(&bytes),
            "{bytes} of {len}"
        );
    }
}

#[test]
fn a_silence_saves_up_one_burst_and_no_more() {
    let start = Instant::now();
    let mut budget = Budget::new(80_000, SAVED);
    budget.due(start);
    let later = start + Duration::from_secs(3_600);
    let mut datagrams = 0;
    while budget.due(later) == later {
        budget.spend(100);
        datagrams += 1;
    }
    assert_eq!(datagrams, 20);
}
