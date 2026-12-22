//! When a WebRTC pair tries the direct route again, and when it is back.

use std::time::{Duration, SystemTime};

use citadel_wire::udp_traversal::turn_relay::{TurnPolicy, TurnRelayConfig, TurnServerCredential};

use citadel_io::tokio;
use netbeam::sync::test_utils::create_streams_with_addrs;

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
fn the_leader_moves_the_pair_only_when_both_ends_proved_a_route() {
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

// Test bound (PCND): an in-memory pair answers at once; this only keeps a silent peer's case short.
const SETTLE: Duration = Duration::from_millis(300);

/// Both ends settle one try, the leader having proved `leader_proven` and the other end
/// `other_proven`; what each was told.
async fn settled(leader_proven: bool, other_proven: bool) -> (Option<bool>, Option<bool>) {
    let (receiver, initiator) = create_streams_with_addrs().await;
    tokio::join!(
        settle(&initiator, true, leader_proven, SETTLE),
        settle(&receiver, false, other_proven, SETTLE),
    )
}

#[tokio::test]
async fn both_ends_move_when_both_proved_a_route() {
    assert_eq!(settled(true, true).await, (Some(true), Some(true)));
}

#[tokio::test]
async fn neither_end_moves_when_one_did_not_prove_a_route() {
    assert_eq!(settled(true, false).await, (Some(false), Some(false)));
    assert_eq!(settled(false, true).await, (Some(false), Some(false)));
}

#[tokio::test]
async fn an_end_whose_peer_is_silent_moves_nowhere_within_its_bound() {
    for leads in [true, false] {
        let (receiver, _silent) = create_streams_with_addrs().await;
        let started = std::time::Instant::now();
        assert_eq!(settle(&receiver, leads, true, SETTLE).await, None);
        assert!(started.elapsed() < SETTLE * 3, "leads: {leads}");
    }
}
