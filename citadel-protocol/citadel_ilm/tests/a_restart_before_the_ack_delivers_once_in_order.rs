//! A message survives either end going down before it is acknowledged, and
//! reaches the peer's application exactly once and in order.
//!
//! The sender's queue is its store: a restarted sender finds what it had not
//! had acknowledged and sends it. The receiver's frontier is its store too: a
//! restarted receiver that already delivered a message takes the sender's
//! retransmission for the duplicate it is, acknowledges it, and does not hand
//! it on again. Each acknowledgement reaches the layer above (`AckReport`).

mod support;

use async_trait::async_trait;
use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage, TEST_LIMITS,
};
use intersession_layer_messaging::{Backend, IlmOptions, MessageMetadata, Queues, ILM};
use intersession_layer_messaging::{
    InboundFrame, NetworkError, OutboundFrame, UnderlyingSessionTransport,
};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use support::eventually;

const ALICE: usize = 1;
const BOB: usize = 2;
const SENT: [u8; 3] = [10, 11, 12];

/// Bob's side of the wire, losing everything he sends while `muted`.
#[derive(Clone)]
struct Muted {
    inner: InMemoryNetwork<TestMessage>,
    muted: Arc<AtomicBool>,
}

#[async_trait]
impl UnderlyingSessionTransport for Muted {
    type Message = TestMessage;

    async fn next_message(&self) -> Option<InboundFrame<TestMessage>> {
        self.inner.next_message().await
    }

    async fn send_message(
        &self,
        frame: OutboundFrame<TestMessage>,
    ) -> Result<(), NetworkError<OutboundFrame<TestMessage>>> {
        if self.muted.load(Ordering::SeqCst) {
            return Ok(());
        }
        self.inner.send_message(frame).await
    }

    async fn connected_peers(&self) -> Vec<usize> {
        self.inner.connected_peers().await
    }

    fn local_id(&self) -> usize {
        self.inner.local_id()
    }
}

type Inbox = citadel_io::tokio::sync::mpsc::UnboundedReceiver<TestMessage>;
type Acks = citadel_io::tokio::sync::mpsc::UnboundedReceiver<(usize, Vec<TestMessage>)>;

fn reporting() -> (Queues<TestMessage>, Acks) {
    let (tx, rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    (
        Queues {
            limits: TEST_LIMITS,
            on_acknowledged: Arc::new(tx),
            ..test_queues()
        },
        rx,
    )
}

fn inbox() -> (
    citadel_io::tokio::sync::mpsc::UnboundedSender<TestMessage>,
    Inbox,
) {
    citadel_io::tokio::sync::mpsc::unbounded_channel()
}

/// Everything the application is handed within `within`, as the bytes sent.
async fn drain(inbox: &mut Inbox, within: Duration) -> Vec<u8> {
    let mut got = Vec::new();
    while let Ok(Some(m)) = citadel_io::tokio::time::timeout(within, inbox.recv()).await {
        got.extend_from_slice(m.contents());
    }
    got
}

/// The bytes of every message the layer above was told was acknowledged.
fn acknowledged(acks: &mut Acks) -> Vec<u8> {
    let mut got = Vec::new();
    while let Ok((peer, rows)) = acks.try_recv() {
        assert_eq!(peer, BOB, "an acknowledgement reported for the wrong peer");
        rows.iter()
            .for_each(|m| got.extend_from_slice(m.contents()));
    }
    got.sort_unstable();
    got
}

async fn outbound_empty(backend: &InMemoryBackend<TestMessage>) -> bool {
    eventually(Duration::from_secs(5), || async {
        backend
            .get_pending_outbound()
            .await
            .expect("read outbound")
            .is_empty()
    })
    .await
}

#[citadel_io::tokio::test]
async fn a_sender_restarted_before_the_ack_still_delivers_once_and_in_order() {
    let network = InMemoryNetwork::<TestMessage>::new();
    let store = InMemoryBackend::<TestMessage>::new();
    let (queues, mut acks) = reporting();
    let (sink, _) = inbox();
    let alice = ILM::new(
        store.clone(),
        sink,
        network.add_peer(ALICE).await,
        IlmOptions::LEGACY,
        queues.clone(),
    )
    .await
    .expect("alice");
    // Bob is not on the network: nothing can be acknowledged.
    for byte in SENT {
        alice.send_to(BOB, vec![byte]).await.expect("queued");
    }
    drop(alice);

    let (to_bob, mut bob_app) = inbox();
    let _bob = ILM::new(
        InMemoryBackend::new(),
        to_bob,
        network.add_peer(BOB).await,
        IlmOptions::LEGACY,
        reporting().0,
    )
    .await
    .expect("bob");
    let (sink, _) = inbox();
    let _alice = ILM::new(
        store.clone(),
        sink,
        network.add_peer(ALICE).await,
        IlmOptions::LEGACY,
        queues,
    )
    .await
    .expect("alice, restarted on her store");

    assert_eq!(
        drain(&mut bob_app, Duration::from_secs(3)).await,
        SENT.to_vec(),
        "not delivered once each, in order"
    );
    assert!(
        outbound_empty(&store).await,
        "acknowledged messages are still queued"
    );
    assert_eq!(
        acknowledged(&mut acks),
        SENT.to_vec(),
        "the layer above was not told of every delivery"
    );
}

#[citadel_io::tokio::test]
async fn a_receiver_restarted_before_its_ack_does_not_deliver_again() {
    let network = InMemoryNetwork::<TestMessage>::new();
    let alice_store = InMemoryBackend::<TestMessage>::new();
    let bob_store = InMemoryBackend::<TestMessage>::new();
    let (queues, mut acks) = reporting();
    let (sink, _) = inbox();
    let _alice = ILM::new(
        alice_store.clone(),
        sink,
        network.add_peer(ALICE).await,
        IlmOptions::LEGACY,
        queues,
    )
    .await
    .expect("alice");

    // Bob delivers, and everything he says back is lost: no ACK, no Poll.
    let muted = Arc::new(AtomicBool::new(true));
    let wire = Muted {
        inner: network.add_peer(BOB).await,
        muted: muted.clone(),
    };
    let (to_bob, mut bob_app) = inbox();
    let bob = ILM::new(
        bob_store.clone(),
        to_bob,
        wire,
        IlmOptions::LEGACY,
        reporting().0,
    )
    .await
    .expect("bob");
    for byte in SENT {
        _alice.send_to(BOB, vec![byte]).await.expect("queued");
    }
    // Stop-and-wait: with nothing acknowledged, only the head goes out.
    let mut delivered = drain(&mut bob_app, Duration::from_secs(2)).await;
    assert_eq!(
        delivered,
        SENT[..1],
        "precondition: Bob delivered before going down"
    );
    assert!(
        acknowledged(&mut acks).is_empty(),
        "precondition: nothing was acknowledged"
    );

    drop(bob);
    muted.store(false, Ordering::SeqCst);
    let (to_bob, mut bob_app) = inbox();
    let _bob = ILM::new(
        bob_store,
        to_bob,
        network.add_peer(BOB).await,
        IlmOptions::LEGACY,
        reporting().0,
    )
    .await
    .expect("bob, restarted on his store");

    assert!(
        outbound_empty(&alice_store).await,
        "the retransmissions were never acknowledged"
    );
    delivered.extend(drain(&mut bob_app, Duration::from_secs(1)).await);
    assert_eq!(
        delivered,
        SENT.to_vec(),
        "a retransmission was delivered a second time"
    );
    assert_eq!(
        acknowledged(&mut acks),
        SENT.to_vec(),
        "the layer above was not told of every delivery"
    );
}
