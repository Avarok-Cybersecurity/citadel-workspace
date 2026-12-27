//! The heal's schedule (`heal::next_attempt`), pure.
use super::*;
use crate::proto::link::test_policy::policy;
use std::time::Duration;

const DROP: Millis = Millis(10_000);

#[test]
fn the_first_attempt_is_at_once_and_later_ones_back_off() {
    let p = policy();
    assert_eq!(next_attempt(&p, DROP, DROP, 1), Some(DROP));
    assert_eq!(
        next_attempt(&p, DROP, DROP, 2),
        Some(DROP.after(Duration::from_secs(1)))
    );
    assert_eq!(
        next_attempt(&p, DROP, DROP, 3),
        Some(DROP.after(Duration::from_secs(2)))
    );
}

#[test]
fn the_heal_gives_up_past_its_attempt_cap() {
    let p = policy();
    let cap = p.heal.max_attempts.unwrap();
    assert!(next_attempt(&p, DROP, DROP, cap).is_some());
    assert_eq!(next_attempt(&p, DROP, DROP, cap + 1), None);
}

#[test]
fn no_attempt_starts_once_the_grace_has_run_out() {
    let mut p = policy();
    p.heal.max_attempts = None;
    let grace_end = DROP.after(p.reattach_grace);
    let just_before = Millis(grace_end.0 - 1);
    assert_eq!(next_attempt(&p, DROP, just_before, 1), Some(just_before));
    assert_eq!(next_attempt(&p, DROP, grace_end, 1), None);
    p.heal.give_up_after = Some(Duration::from_secs(5));
    assert_eq!(
        next_attempt(&p, DROP, DROP.after(Duration::from_secs(5)), 1),
        None
    );
}
