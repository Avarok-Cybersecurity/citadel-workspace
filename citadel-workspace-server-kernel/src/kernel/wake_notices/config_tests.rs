use super::config::{resolve, WakeConfig};
use super::test_support::DAY_MS;

const SHIPPED: WakeConfig = WakeConfig {
    link_ttl_seconds: 86_400,
    per_pair_burst: 3,
    per_pair_refill_seconds: 60,
    per_sender_per_hour: 30,
};

#[test]
fn a_server_without_the_table_does_not_start() {
    assert!(resolve(None).is_err());
}

#[test]
fn a_link_that_lives_no_time_or_past_the_longest_is_refused() {
    for link_ttl_seconds in [0, 30 * 24 * 60 * 60 + 1, u64::MAX] {
        let config = WakeConfig {
            link_ttl_seconds,
            ..SHIPPED
        };
        assert!(resolve(Some(&config)).is_err(), "{link_ttl_seconds}");
    }
    assert_eq!(
        resolve(Some(&SHIPPED)).expect("a day").link.link_ttl_ms,
        DAY_MS
    );
}

#[test]
fn a_limit_of_nothing_is_refused() {
    for config in [
        WakeConfig {
            per_pair_burst: 0,
            ..SHIPPED
        },
        WakeConfig {
            per_pair_refill_seconds: 0,
            ..SHIPPED
        },
        WakeConfig {
            per_sender_per_hour: 0,
            ..SHIPPED
        },
    ] {
        assert!(resolve(Some(&config)).is_err(), "{config:?}");
    }
    let limits = resolve(Some(&SHIPPED)).expect("limits").limits;
    assert_eq!(
        (
            limits.per_pair_burst,
            limits.per_pair_refill_ms,
            limits.per_sender_per_hour
        ),
        (3, 60_000, 30)
    );
}
