use super::config::{resolve, WakeConfig, WakeLinkPolicy};
use super::rules::{decide_wake_link, NewWakeLink};

const DAY: WakeLinkPolicy = WakeLinkPolicy {
    link_ttl_ms: 86_400_000,
};

#[test]
fn a_server_without_the_table_does_not_start() {
    assert!(resolve(None).is_err());
}

#[test]
fn a_link_that_lives_no_time_or_past_the_longest_is_refused() {
    for link_ttl_seconds in [0, 30 * 24 * 60 * 60 + 1, u64::MAX] {
        assert!(
            resolve(Some(&WakeConfig { link_ttl_seconds })).is_err(),
            "{link_ttl_seconds}"
        );
    }
    assert_eq!(
        resolve(Some(&WakeConfig {
            link_ttl_seconds: 86_400
        }))
        .expect("a day"),
        DAY
    );
}

#[test]
fn a_wake_link_lives_its_ttl_from_now() {
    assert_eq!(
        decide_wake_link("bob", "/messages", &DAY, 1_000),
        Ok(NewWakeLink {
            expires_ms: 86_401_000
        })
    );
}

#[test]
fn a_target_outside_the_app_or_a_bad_recipient_is_refused() {
    for target in [
        "//evil.example/x",
        "https://evil.example",
        "/\\evil",
        "/connect",
        "",
    ] {
        assert!(
            decide_wake_link("bob", target, &DAY, 0).is_err(),
            "{target:?}"
        );
    }
    for recipient in ["", "bo\nb"] {
        assert!(
            decide_wake_link(recipient, "/messages", &DAY, 0).is_err(),
            "{recipient:?}"
        );
    }
}
