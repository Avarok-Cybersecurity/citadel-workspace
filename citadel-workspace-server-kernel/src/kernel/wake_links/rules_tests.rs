use super::rules::{decide_wake_link, NewWakeLink};
use crate::kernel::wake_notices::test_support::TEST_POLICY;

const DAY: crate::kernel::wake_notices::config::WakeLinkPolicy = TEST_POLICY.link;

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
