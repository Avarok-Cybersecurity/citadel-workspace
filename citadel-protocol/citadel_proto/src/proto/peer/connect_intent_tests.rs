//! A connection's intent is taken once, and reliable traffic withdraws it.

use super::*;
use crate::proto::state_container::test_support::state_container;

#[citadel_io::tokio::test]
async fn a_call_intent_is_taken_once_and_messaging_withdraws_it() {
    let container = state_container(false, 0).await;
    let mut state = inner_mut_state!(container);
    assert!(!take_for_call(&mut state, 7), "no intent: messaging");
    record(&mut state, 7, TrafficClass::Unreliable);
    assert!(take_for_call(&mut state, 7));
    assert!(!take_for_call(&mut state, 7), "consumed by one connection");
    record(&mut state, 7, TrafficClass::Unreliable);
    record(&mut state, 7, TrafficClass::Reliable);
    assert!(!take_for_call(&mut state, 7), "withdrawn");
    record(&mut state, 8, TrafficClass::Unreliable);
    assert!(!take_for_call(&mut state, 7), "per peer");
    assert!(take_for_call(&mut state, 8));
}
