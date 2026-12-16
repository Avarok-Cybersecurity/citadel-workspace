//! An instance replaced on the same store, its outbound cycle stopped just after a frame left,
//! never has that message delivered twice.
//!
//! The frame reached the peer, but nothing in the store said it was sent: that was recorded only
//! after the transport took it. The replacement read the peer's frontier as another numbering's,
//! renumbered the message and sent it again under a new id, which the peer's dedupe -- by id --
//! cannot recognise. Now what is about to leave is recorded first (sent_through.rs).

mod support;

use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{Backend, IlmOptions, MessageMetadata, ILM};
use std::sync::atomic::Ordering;
use std::time::Duration;
use support::eventually;
use support::switch::{Switched, Switches};

const ALICE: usize = 1;
const BOB: usize = 2;
const PATIENCE: Duration = Duration::from_secs(5);

type Inbox = citadel_io::tokio::sync::mpsc::UnboundedReceiver<TestMessage>;

type Node = ILM<
    TestMessage,
    InMemoryBackend<TestMessage>,
    citadel_io::tokio::sync::mpsc::UnboundedSender<TestMessage>,
    Switched,
>;

/// `id` on the network over `store`, its application's inbox, and its wire.
async fn node(
    network: &InMemoryNetwork<TestMessage>,
    id: usize,
    store: &InMemoryBackend<TestMessage>,
    switches: &Switches,
) -> (Node, Inbox, Switched) {
    start(network, id, None, store, switches).await
}

async fn start(
    network: &InMemoryNetwork<TestMessage>,
    id: usize,
    speaks_as: Option<usize>,
    store: &InMemoryBackend<TestMessage>,
    switches: &Switches,
) -> (Node, Inbox, Switched) {
    let (app, inbox) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let wire = Switched {
        inner: network.add_peer(id).await,
        switches: switches.clone(),
        speaks_as,
    };
    let ilm = ILM::new(
        store.clone(),
        app,
        wire.clone(),
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("a node");
    (ilm, inbox, wire)
}

async fn more(inbox: &mut Inbox, within: Duration) -> Vec<u8> {
    let mut got = Vec::new();
    while let Ok(Some(m)) = citadel_io::tokio::time::timeout(within, inbox.recv()).await {
        got.extend_from_slice(m.contents());
    }
    got
}

#[citadel_io::tokio::test]
async fn a_frame_that_left_just_before_the_sender_was_replaced_is_delivered_once() {
    let network = InMemoryNetwork::<TestMessage>::new();
    let store = InMemoryBackend::<TestMessage>::new();
    // Bob takes and delivers, but what he says back is held until the replacement is up.
    let bob_wire = Switches::default();
    bob_wire.hold.store(true, Ordering::SeqCst);
    let (_bob, mut bob, bob_link) = node(&network, BOB, &InMemoryBackend::new(), &bob_wire).await;

    // The first instance: its cycle stops right after the frame leaves.
    let first_wire = Switches::default();
    first_wire.stall_after_data.store(true, Ordering::SeqCst);
    let (first, _, _) = node(&network, ALICE, &store, &first_wire).await;
    let stalled = first_wire.stalled.notified();
    first.send_to(BOB, vec![10]).await.expect("queued");
    citadel_io::tokio::time::timeout(PATIENCE, stalled)
        .await
        .expect("the frame left");
    assert_eq!(
        more(&mut bob, Duration::from_millis(500)).await,
        [10],
        "precondition"
    );
    drop(first);

    // The replacement on the same store sends nothing itself, so Bob's ACK of the frame the
    // first instance sent is the only thing it decides on.
    let second_wire = Switches::default();
    second_wire.refuse_data.store(true, Ordering::SeqCst);
    let (_second, _, _) = node(&network, ALICE, &store, &second_wire).await;
    bob_link.release().await;
    let cleared = eventually(PATIENCE, || async {
        store.get_pending_outbound().await.expect("read").is_empty()
    })
    .await;
    second_wire.refuse_data.store(false, Ordering::SeqCst);
    assert!(cleared, "the delivered message was not taken as delivered");
    assert!(
        more(&mut bob, Duration::from_secs(2)).await.is_empty(),
        "delivered twice"
    );
}

/// Two instances live on one store. The second loaded what was sent before the first sent the
/// frame; the peer's ACK of it reaches the second, which must take in what the first recorded
/// before it reads the ACK as another numbering's frontier.
#[citadel_io::tokio::test]
async fn a_frame_another_live_instance_sent_is_delivered_once() {
    const SHADOW: usize = 99;
    let network = InMemoryNetwork::<TestMessage>::new();
    let store = InMemoryBackend::<TestMessage>::new();
    let bob_wire = Switches::default();
    bob_wire.hold.store(true, Ordering::SeqCst);
    let (_bob, mut bob, bob_link) = node(&network, BOB, &InMemoryBackend::new(), &bob_wire).await;

    // The first instance speaks as Alice from another address and stalls after its frame.
    let first_wire = Switches::default();
    first_wire.stall_after_data.store(true, Ordering::SeqCst);
    let (first, _, _) = start(&network, SHADOW, Some(ALICE), &store, &first_wire).await;
    // The second holds Alice's address and sees no peer yet, so it sends nothing.
    let second_wire = Switches::default();
    second_wire.hide_peers.store(true, Ordering::SeqCst);
    let (_second, _, _) = node(&network, ALICE, &store, &second_wire).await;

    let stalled = first_wire.stalled.notified();
    first.send_to(BOB, vec![10]).await.expect("queued");
    citadel_io::tokio::time::timeout(PATIENCE, stalled)
        .await
        .expect("the frame left");
    assert_eq!(
        more(&mut bob, Duration::from_millis(500)).await,
        [10],
        "precondition"
    );

    bob_link.release().await;
    second_wire.hide_peers.store(false, Ordering::SeqCst);
    let cleared = eventually(PATIENCE, || async {
        store.get_pending_outbound().await.expect("read").is_empty()
    })
    .await;
    assert!(cleared, "the delivered message was not taken as delivered");
    assert!(
        more(&mut bob, Duration::from_secs(2)).await.is_empty(),
        "delivered twice"
    );
}
