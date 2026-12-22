//! When a WebRTC pair tries the direct route again, and when it is back.

use std::time::{Duration, SystemTime};

use citadel_wire::udp_traversal::turn_relay::{TurnPolicy, TurnRelayConfig, TurnServerCredential};

use super::super::p2p_plan::plan_p2p;
use super::*;

fn turn() -> TurnRelayConfig {
    // Test value (PCND): an expiry far past the test's clock.
    let expires = SystemTime::now() + Duration::from_secs(3_600);
    let server =
        TurnServerCredential::new("turn:relay.example.net:3478", "u", "p", Some(expires)).unwrap();
    TurnRelayConfig::new(vec![server], TurnPolicy::Fallback)
}

fn stages(plan: &P2pPlan) -> Vec<PathStage> {
    plan.steps.iter().map(|timed| timed.step.stage()).collect()
}

#[test]
fn a_return_attempt_tries_the_direct_route_alone() {
    let plan = plan_p2p(false, Some(turn()));
    let back = return_plan(&plan).expect("a direct step");
    assert_eq!(stages(&back), vec![PathStage::Direct]);
}

#[test]
fn a_plan_without_a_direct_step_has_no_return() {
    // Both NATs unpredictable: the plan holds the relay alone.
    let plan = plan_p2p(true, Some(turn()));
    assert!(return_plan(&plan).is_none());
}

#[test]
fn the_pair_tries_only_when_both_ends_are_on_the_relay() {
    assert!(tries(true, true));
    assert!(!tries(true, false));
    assert!(!tries(false, true));
    assert!(!tries(false, false));
}

#[test]
fn the_pair_is_back_only_when_both_ends_moved() {
    assert!(back(true, true));
    assert!(!back(true, false));
    assert!(!back(false, true));
}

#[test]
fn each_failed_try_waits_longer_up_to_the_most() {
    assert_eq!(next_wait(RETURN_FIRST_WAIT), RETURN_FIRST_WAIT * 2);
    assert_eq!(next_wait(RETURN_MAX_WAIT), RETURN_MAX_WAIT);
    assert_eq!(
        next_wait(RETURN_MAX_WAIT / 2 + RETURN_FIRST_WAIT),
        RETURN_MAX_WAIT
    );
}
