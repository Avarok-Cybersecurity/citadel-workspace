use super::*;

const DAY: u64 = 86_400_000;
const NOW: u64 = 100 * DAY;

fn ended(peer_cid: u64, days_ago: u64) -> EndedPair {
    EndedPair {
        peer_cid,
        ended_by: EndedBy::Peer,
        at_ms: NOW - days_ago * DAY,
    }
}

fn retention(days: u64, max_per_account: usize) -> EndedPairRetention {
    EndedPairRetention {
        max_age_ms: days * DAY,
        max_per_account,
    }
}

#[test]
fn a_record_older_than_the_retention_is_dropped() {
    let kept = retention(30, 10).retained(vec![ended(1, 5), ended(2, 31)], NOW);
    assert_eq!(kept.kept, [ended(1, 5)]);
    assert_eq!(kept.dropped, [2]);
}

#[test]
fn a_record_exactly_at_the_retention_is_kept() {
    let kept = retention(30, 10).retained(vec![ended(1, 30)], NOW);
    assert_eq!(kept.kept, [ended(1, 30)]);
}

#[test]
fn past_the_limit_the_oldest_go_first() {
    let kept = retention(30, 2).retained(vec![ended(1, 9), ended(2, 1), ended(3, 4)], NOW);
    assert_eq!(kept.kept, [ended(2, 1), ended(3, 4)]);
    assert_eq!(kept.dropped, [1]);
}

#[test]
fn a_retention_of_none_per_account_keeps_nothing() {
    let kept = retention(30, 0).retained(vec![ended(1, 1)], NOW);
    assert!(kept.kept.is_empty());
    assert_eq!(kept.dropped, [1]);
}

#[test]
fn a_record_from_a_clock_ahead_of_now_is_kept() {
    let ahead = EndedPair {
        at_ms: NOW + DAY,
        ..ended(1, 0)
    };
    assert_eq!(retention(30, 10).retained(vec![ahead], NOW).kept, [ahead]);
}

#[test]
fn a_record_reads_back_as_it_was_stored() {
    for ended_by in [EndedBy::ThisAccount, EndedBy::Peer] {
        let record = EndedPair {
            ended_by,
            ..ended(7, 3)
        };
        assert_eq!(EndedPair::from_stored(7, &record.to_stored()), Some(record));
    }
}

#[test]
fn a_value_that_is_not_a_record_is_not_read_as_one() {
    let mut stored = ended(7, 3).to_stored();
    assert_eq!(EndedPair::from_stored(7, &stored[..8]), None);
    stored[0] = 9;
    assert_eq!(EndedPair::from_stored(7, &stored), None);
}
