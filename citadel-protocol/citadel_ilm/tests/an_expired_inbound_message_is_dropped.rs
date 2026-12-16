//! The inbound queue is bounded too: rows expire, and a full queue refuses
//! arrivals -- except the one that can be delivered at once.
//!
//! Neither drop loses anything. An inbound row was never delivered, so never
//! acknowledged, and the sender still has it; what matters is that its
//! retransmission is accepted again rather than taken for a duplicate.

use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{
    Backend, IlmOptions, MessageMetadata, Payload, QueueLimits, Queues, ILM,
};
use std::sync::Arc;
use std::time::Duration;

const LOCAL: usize = 0;
const PEER: usize = 1;
const HOUR: Duration = Duration::from_secs(3600);

type Inbox = citadel_io::tokio::sync::mpsc::UnboundedReceiver<TestMessage>;

async fn start(
    limits: QueueLimits,
) -> (
    impl Drop,
    InMemoryBackend<TestMessage>,
    InMemoryNetwork<TestMessage>,
    Inbox,
) {
    let (report, _) =
        citadel_io::tokio::sync::mpsc::unbounded_channel::<(usize, Vec<TestMessage>)>();
    let network = InMemoryNetwork::<TestMessage>::new();
    let peer = network.add_peer(PEER).await;
    let local = network.add_peer(LOCAL).await;
    let backend = InMemoryBackend::<TestMessage>::new();
    let (tx, rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let queues = Queues {
        limits,
        on_acknowledged: Arc::new(report),
        ..test_queues()
    };
    let ilm = ILM::new(backend.clone(), tx, local, IlmOptions::LEGACY, queues)
        .await
        .expect("ILM");
    (ilm, backend, peer, rx)
}

async fn send(peer: &InMemoryNetwork<TestMessage>, id: usize) {
    peer.send_to_peer(
        LOCAL,
        Payload::Message(TestMessage::construct_from_parts(PEER, LOCAL, id, vec![0])),
    )
    .await
    .expect("send");
}

async fn queued(backend: &InMemoryBackend<TestMessage>) -> usize {
    backend.get_pending_inbound().await.expect("read").len()
}

async fn delivered(inbox: &mut Inbox, within: Duration) -> Vec<usize> {
    let mut ids = Vec::new();
    while let Ok(Some(m)) = citadel_io::tokio::time::timeout(within, inbox.recv()).await {
        ids.push(m.message_id());
    }
    ids
}

async fn settle() {
    citadel_io::tokio::time::sleep(Duration::from_millis(600)).await;
}

#[citadel_io::tokio::test]
async fn an_expired_held_row_is_dropped_and_its_retransmission_accepted() {
    let limits = QueueLimits::new(1024, 4096, Duration::from_millis(400)).expect("limits");
    let (_ilm, backend, peer, mut inbox) = start(limits).await;

    send(&peer, 1).await;
    send(&peer, 3).await; // held: 2 is missing
    assert_eq!(
        delivered(&mut inbox, Duration::from_millis(300)).await,
        vec![1]
    );
    settle().await;
    settle().await;
    assert_eq!(queued(&backend).await, 0, "the held row outlived its TTL");

    // The sender still has 3 and sends it again, then the missing 2 arrives.
    send(&peer, 3).await;
    // Well inside the 400ms TTL, so the row is not expired again meanwhile.
    citadel_io::tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(
        queued(&backend).await,
        1,
        "the retransmission of an expired row was taken for a duplicate"
    );
    send(&peer, 2).await;
    assert_eq!(
        delivered(&mut inbox, Duration::from_secs(2)).await,
        vec![2, 3]
    );
}

#[citadel_io::tokio::test]
async fn a_full_inbound_queue_refuses_all_but_the_next_deliverable() {
    let limits = QueueLimits::new(2, 2, HOUR).expect("limits");
    let (_ilm, backend, peer, mut inbox) = start(limits).await;

    send(&peer, 1).await;
    assert_eq!(
        delivered(&mut inbox, Duration::from_millis(500)).await,
        vec![1]
    );
    send(&peer, 3).await;
    send(&peer, 4).await;
    settle().await;
    send(&peer, 5).await; // over the cap, and not deliverable
    settle().await;
    assert_eq!(
        queued(&backend).await,
        2,
        "an arrival past the total cap was stored"
    );

    send(&peer, 2).await; // over the cap, but it is what the queue waits for
    assert_eq!(
        delivered(&mut inbox, Duration::from_secs(2)).await,
        vec![2, 3, 4]
    );
    send(&peer, 5).await; // the sender's retransmission
    assert_eq!(delivered(&mut inbox, Duration::from_secs(2)).await, vec![5]);
}
