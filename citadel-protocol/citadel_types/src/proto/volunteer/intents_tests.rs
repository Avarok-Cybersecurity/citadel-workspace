use std::time::Duration;

use super::*;

const S: fn(u64) -> Duration = Duration::from_secs;
const A: u64 = 1;
const B: u64 = 2;
const N: RelayNonce = [7; 32];

#[test]
fn an_announced_tunnel_is_matched_once() {
    let mut s = IntentStore::default();
    assert!(s.record(A, 40, B, N, S(0)));
    assert_eq!(s.take(A, B, &N, S(1)), Some(40));
    assert_eq!(s.take(A, B, &N, S(1)), None, "single use");
}

#[test]
fn an_intent_expires_after_its_lifetime() {
    let mut s = IntentStore::default();
    s.record(A, 40, B, N, S(0));
    assert_eq!(s.take(A, B, &N, INTENT_LIFETIME), None);
    s.record(A, 41, B, N, S(100));
    assert_eq!(s.take(A, B, &N, S(100) + INTENT_LIFETIME - S(1)), Some(41));
}

#[test]
fn a_different_forwarder_requester_or_nonce_never_matches() {
    let mut s = IntentStore::default();
    s.record(A, 40, B, N, S(0));
    assert_eq!(s.take(A, 9, &N, S(1)), None, "another forwarder");
    assert_eq!(s.take(9, B, &N, S(1)), None, "another requester");
    let mut other = N;
    other[31] ^= 1;
    assert_eq!(s.take(A, B, &other, S(1)), None, "last byte differs");
    other = N;
    other[0] ^= 0x80;
    assert_eq!(s.take(A, B, &other, S(1)), None, "first byte differs");
    assert_eq!(
        s.take(A, B, &N, S(1)),
        Some(40),
        "mismatches consumed nothing"
    );
}

#[test]
fn a_requester_cannot_grow_the_store_past_its_share() {
    let mut s = IntentStore::default();
    for i in 0..MAX_INTENTS_PER_REQUESTER as u64 {
        assert!(s.record(A, i, B, [i as u8; 32], S(0)));
    }
    assert!(!s.record(A, 99, B, N, S(0)));
    assert!(
        s.record(3, 99, B, N, S(0)),
        "another requester has its own share"
    );
    assert!(
        s.record(A, 99, B, N, INTENT_LIFETIME),
        "expired ones free the share"
    );
}

#[test]
fn prune_forgets_expired_intents() {
    let mut s = IntentStore::default();
    s.record(A, 1, B, N, S(0));
    s.record(3, 2, B, N, S(15));
    s.prune(S(25));
    assert_eq!(s.len(), 1);
    s.prune(S(40));
    assert!(s.is_empty());
}
