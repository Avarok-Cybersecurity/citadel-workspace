//! Through the agent: a gap left by an older agent is passed over, every stored counter keeps the
//! shape the store's raising reads, and a peer that lost its store is heard again.

use super::*;
use citadel_internal_service_connector::messenger::PeerAddress;
use citadel_internal_service_types::InternalServiceResponse;

type Counters = HashMap<PeerAddress, u64>;

fn counters(io: &FakeAgent, cid: u64, name: &str) -> Option<Counters> {
    let bytes = io.store.lock().get(&stored_key(name, cid)).cloned()?;
    Some(bincode2::deserialize(&bytes).expect("a counter map"))
}

/// What an agent that ended between its two writes left: numbers used that nothing carries.
fn numbers_used_without_rows(io: &FakeAgent, cid: u64, how_many: u64) {
    let mut next = counters(io, cid, "next_unique_id").expect("numbered before");
    next.values_mut().for_each(|id| *id += how_many);
    let bytes = bincode2::serialize(&next).expect("encode");
    io.store
        .lock()
        .insert(stored_key("next_unique_id", cid), bytes);
}

/// Alice's agent left a gap of five; restarted with this one, it tells Bob, who shows her next
/// message. Then every counter either side stored is written back through the raising and read
/// back unchanged: a counter of another shape would fail every write of itself.
#[tokio::test]
async fn a_gap_is_passed_over_and_every_counter_round_trips() {
    let (alice, mut bob) = pair();
    let _b = host(&bob).await;
    let a = host(&alice).await;
    send(&a, BOB, b"before").await;
    next(&mut bob.delivered).await;
    all_acknowledged(&alice).await;
    alice.registry.stop(ALICE);
    numbers_used_without_rows(&alice.io, ALICE, 5);

    let a = host(&alice).await;
    send(&a, BOB, b"after the gap").await;
    assert_eq!(
        next(&mut bob.delivered).await.message.to_vec(),
        b"after the gap"
    );

    for name in RISING_KEYS {
        let (io, cid) = if counters(&alice.io, ALICE, name).is_some() {
            (alice.io.clone(), ALICE)
        } else {
            (bob.io.clone(), BOB)
        };
        let before = counters(&io, cid, name).unwrap_or_else(|| panic!("{name} never stored"));
        let write = InternalServiceRequest::LocalDBSetKV {
            request_id: Uuid::new_v4(),
            cid,
            peer_cid: None,
            key: stored_key(name, cid),
            value: bincode2::serialize(&before).expect("encode"),
        };
        let answer = rising::answer(io.clone(), cid, write).await.expect(name);
        assert!(
            matches!(answer, InternalServiceResponse::LocalDBSetKVSuccess(_)),
            "{name}: {answer:?}"
        );
        assert_eq!(counters(&io, cid, name), Some(before), "{name}");
    }
}

/// Bob's store is lost (a new install, site data cleared, a copy replaced by pairing). His fresh
/// numbers start where his clock is, far past what Alice delivered from him; she shows each of
/// his messages once, in order.
#[tokio::test]
async fn a_peer_that_lost_its_store_is_heard_again_once_each() {
    let (mut alice, bob) = pair();
    let _a = host(&alice).await;
    let b = host(&bob).await;
    for body in [&b"one"[..], b"two"] {
        send(&b, ALICE, body).await;
        assert_eq!(next(&mut alice.delivered).await.message.to_vec(), body);
    }
    all_acknowledged(&bob).await;
    bob.registry.stop(BOB);
    bob.io.store.lock().clear();

    let b = host(&bob).await;
    for body in [&b"three"[..], b"four", b"five"] {
        send(&b, ALICE, body).await;
    }
    for body in [&b"three"[..], b"four", b"five"] {
        assert_eq!(next(&mut alice.delivered).await.message.to_vec(), body);
    }
    let more = tokio::time::timeout(Duration::from_secs(2), alice.delivered.recv()).await;
    assert!(more.is_err(), "shown twice: {more:?}");
}
