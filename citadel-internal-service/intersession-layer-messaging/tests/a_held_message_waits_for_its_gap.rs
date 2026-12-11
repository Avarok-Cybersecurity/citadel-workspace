//! A message held behind a gap is delivered when the gap fills, in order --
//! never earlier, however long it has waited.
//!
//! This file used to assert the opposite. After `GAP_PATIENCE_SECS` (20s) a
//! held message was delivered out of order, the frontier jumped the gap, and a
//! set of "skipped" ids let the missing one through late if it ever turned up.
//! Ordering is now strict: a gap is filled by the sender's retransmission, or
//! closed by the sender's vacancy notice, and nothing in between.
//!
//! The receipt timestamps are backdated far past the old patience, so the old
//! behaviour would deliver within one poll; these tests fail if it comes back.

use intersession_layer_messaging::testing::test_queues;
use intersession_layer_messaging::testing::{InMemoryBackend, InMemoryNetwork, TestMessage};
use intersession_layer_messaging::IlmOptions;
use intersession_layer_messaging::{Backend, MessageMetadata, ILM};
use std::time::Duration;

const LOCAL: usize = 0;
const PEER: usize = 1;

/// A receipt time long past any patience the old code had.
const LONG_AGO: u64 = 1;

type Inbox = citadel_io::tokio::sync::mpsc::UnboundedReceiver<TestMessage>;

async fn arrive(backend: &InMemoryBackend<TestMessage>, id: usize) {
    backend
        .store_inbound(TestMessage::construct_from_parts(
            PEER,
            LOCAL,
            id,
            id.to_le_bytes().to_vec(),
        ))
        .await
        .expect("store");
}

async fn next(inbox: &mut Inbox, within: Duration) -> Option<usize> {
    match citadel_io::tokio::time::timeout(within, inbox.recv()).await {
        Ok(Some(m)) => Some(m.message_id()),
        _ => None,
    }
}

#[citadel_io::tokio::test]
async fn a_held_message_is_not_delivered_until_its_gap_fills() {
    let backend = InMemoryBackend::<TestMessage>::new();
    arrive(&backend, 1).await;
    arrive(&backend, 3).await;

    let (tx, mut rx) = citadel_io::tokio::sync::mpsc::unbounded_channel::<TestMessage>();
    let network = InMemoryNetwork::<TestMessage>::new().add_peer(LOCAL).await;
    let ilm = ILM::new(
        backend.clone(),
        tx,
        network,
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("ILM");
    // Held "for ever" as far as any patience is concerned.
    ilm.tracker_for_tests()
        .received_messages
        .insert((PEER, 3), LONG_AGO);

    assert_eq!(next(&mut rx, Duration::from_secs(5)).await, Some(1));
    assert_eq!(
        next(&mut rx, Duration::from_secs(2)).await,
        None,
        "3 was delivered while 2 was still missing"
    );

    // The straggler arrives -- a retransmission, as the sender would send it.
    arrive(&backend, 2).await;
    assert_eq!(next(&mut rx, Duration::from_secs(5)).await, Some(2));
    assert_eq!(next(&mut rx, Duration::from_secs(5)).await, Some(3));

    // And a retransmission of something delivered is not delivered twice.
    arrive(&backend, 2).await;
    assert_eq!(
        next(&mut rx, Duration::from_secs(2)).await,
        None,
        "a retransmission of a delivered message was delivered again"
    );
    drop(ilm);
}

/// A wide gap is no different: nothing past it goes until everything beneath
/// it has, and then all of it goes, in order. (The old bound on how much of a
/// gap could be recovered late is gone with the late delivery itself.)
#[citadel_io::tokio::test]
async fn a_wide_gap_delivers_everything_in_order_once_filled() {
    const FAR: usize = 300;
    let backend = InMemoryBackend::<TestMessage>::new();
    arrive(&backend, 1).await;
    arrive(&backend, FAR).await;

    let (tx, mut rx) = citadel_io::tokio::sync::mpsc::unbounded_channel::<TestMessage>();
    let network = InMemoryNetwork::<TestMessage>::new().add_peer(LOCAL).await;
    let ilm = ILM::new(
        backend.clone(),
        tx,
        network,
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("ILM");
    ilm.tracker_for_tests()
        .received_messages
        .insert((PEER, FAR), LONG_AGO);

    assert_eq!(next(&mut rx, Duration::from_secs(5)).await, Some(1));
    assert_eq!(
        next(&mut rx, Duration::from_secs(2)).await,
        None,
        "the far id was delivered across a gap"
    );

    for id in 2..FAR {
        arrive(&backend, id).await;
    }
    let mut seen = Vec::new();
    while let Some(id) = next(&mut rx, Duration::from_secs(5)).await {
        seen.push(id);
        if id == FAR {
            break;
        }
    }
    assert_eq!(
        seen,
        (2..=FAR).collect::<Vec<_>>(),
        "the gap's contents were not delivered exactly once each, in order"
    );
    drop(ilm);
}
