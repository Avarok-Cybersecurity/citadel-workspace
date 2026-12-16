//! A stall or a resync re-sends what was never acknowledged -- never what was.
//!
//! Both recovery paths -- the peer's "fresh state" Poll and
//! `MAX_CONSECUTIVE_BLOCKS` -- used to clear `last_acked` along with
//! `last_sent`, so every id the peer had already confirmed became sendable
//! again. And a Poll reported the highest id that had ARRIVED, which the
//! sender takes as an implicit ACK: an id held behind a gap was acknowledged
//! before it was delivered, and the missing one beneath it was dropped.

use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{
    Backend, IlmOptions, InboundFrame, MessageMetadata, Payload, UnderlyingSessionTransport, ILM,
};
use std::collections::HashMap;
use std::time::{Duration, Instant};

const LOCAL: usize = 0;
const BOB: usize = 2;

async fn frames(bob: &InMemoryNetwork<TestMessage>, within: Duration) -> Vec<Payload<TestMessage>> {
    let deadline = Instant::now() + within;
    let mut seen = Vec::new();
    while Instant::now() < deadline {
        if let Ok(Some(InboundFrame { payload, .. })) =
            citadel_io::tokio::time::timeout(Duration::from_millis(100), bob.next_message()).await
        {
            seen.push(payload);
        }
    }
    seen
}

fn data_ids(frames: &[Payload<TestMessage>]) -> Vec<usize> {
    frames
        .iter()
        .filter_map(|p| match p {
            Payload::Message(m) => Some(m.message_id()),
            _ => None,
        })
        .collect()
}

#[citadel_io::tokio::test]
async fn a_fresh_state_poll_does_not_resend_acknowledged_messages() {
    let backend = InMemoryBackend::<TestMessage>::new();
    // Bob acknowledged through 5. Row 3 is one whose clear never happened;
    // row 6 was never acknowledged.
    let acked: HashMap<usize, usize> = HashMap::from([(BOB, 5)]);
    backend
        .store_value("last_acked", &bincode2::serialize(&acked).expect("encode"))
        .await
        .expect("seed ack");
    for id in [3, 6] {
        backend
            .store_outbound(TestMessage::construct_from_parts(LOCAL, BOB, id, vec![0]))
            .await
            .expect("queue");
    }

    let network = InMemoryNetwork::<TestMessage>::new();
    let bob = network.add_peer(BOB).await;
    let local = network.add_peer(LOCAL).await;
    let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel::<TestMessage>();
    let _ilm = ILM::new(
        backend.clone(),
        tx,
        local,
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("ILM");

    // Bob comes back with nothing: "I have received nothing from you".
    bob.send_to_peer(
        LOCAL,
        Payload::Poll {
            from_id: BOB,
            to_id: LOCAL,
            last_received_from_peer: None,
        },
    )
    .await
    .expect("poll");

    let sent = data_ids(&frames(&bob, Duration::from_secs(3)).await);
    assert!(
        !sent.contains(&3),
        "id 3 was sent although Bob acknowledged through 5: {sent:?}"
    );
    assert!(
        sent.contains(&6),
        "the unacknowledged id 6 must still be sent: {sent:?}"
    );
}

#[citadel_io::tokio::test]
async fn a_poll_reports_the_delivered_frontier_not_the_highest_arrival() {
    let backend = InMemoryBackend::<TestMessage>::new();
    // 1 delivered; 3 arrived and is held behind the missing 2.
    let delivered: HashMap<usize, usize> = HashMap::from([(BOB, 1)]);
    let arrived: HashMap<usize, usize> = HashMap::from([(BOB, 3)]);
    backend
        .store_value(
            "last_delivered",
            &bincode2::serialize(&delivered).expect("encode"),
        )
        .await
        .expect("seed frontier");
    backend
        .store_value(
            "last_received_from",
            &bincode2::serialize(&arrived).expect("encode"),
        )
        .await
        .expect("seed arrival");
    backend
        .store_inbound(TestMessage::construct_from_parts(BOB, LOCAL, 3, vec![3]))
        .await
        .expect("held");

    let network = InMemoryNetwork::<TestMessage>::new();
    let bob = network.add_peer(BOB).await;
    let local = network.add_peer(LOCAL).await;
    let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel::<TestMessage>();
    let _ilm = ILM::new(
        backend.clone(),
        tx,
        local,
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("ILM");

    let reported: Vec<Option<usize>> = frames(&bob, Duration::from_secs(2))
        .await
        .into_iter()
        .filter_map(|p| match p {
            Payload::Poll {
                last_received_from_peer,
                ..
            } => Some(last_received_from_peer),
            _ => None,
        })
        .collect();
    assert_eq!(
        reported,
        vec![Some(1)],
        "the Poll must carry the delivered frontier (1); 3 is held, and reporting it \
         lets Bob drop the missing 2"
    );
}
