//! A messenger whose connection has ended still delivers, in order, every message that reached it,
//! and only then ends.
//!
//! The stream checked the connection's `is_active` before reading, so a connection's end (a
//! virtual connection's drop clears the flag and shuts its manager down) discarded everything
//! already queued for the reader. Here the receiving side is ended exactly that way, with the
//! whole burst queued and unread.
use super::{MessengerLayerOrderedMessage, QueueWindow, RatchetManagerMessengerLayer};
use crate::ratchets::ratchet_manager::tests::{create_ratchet_managers, TestRatchetManager};
use crate::ratchets::stacked::StackedRatchet;
use citadel_io::tokio;
use citadel_types::crypto::SecrecyMode;
use futures::StreamExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

type Messenger =
    RatchetManagerMessengerLayer<futures::channel::mpsc::SendError, StackedRatchet, u64>;

const SENT: u64 = 32;
/// Test bound (PCND): a shut-down manager lingers about two seconds for packets in transit before
/// it halts; generous for a loaded CI runner. A passing run waits on neither bound.
const BOUND: Duration = Duration::from_secs(30);

fn messenger(
    manager: TestRatchetManager<StackedRatchet, MessengerLayerOrderedMessage<u64>>,
    is_active: Arc<AtomicBool>,
) -> Messenger {
    RatchetManagerMessengerLayer::new(
        manager,
        SecrecyMode::BestEffort,
        None,
        is_active,
        tokio::sync::mpsc::unbounded_channel().0,
        QueueWindow {
            bytes: usize::MAX,
            weight: |_| 0,
        },
    )
}

#[tokio::test(flavor = "multi_thread")]
async fn an_ended_messenger_delivers_what_it_received_then_ends() {
    citadel_logging::setup_log();
    let (alice, bob) =
        create_ratchet_managers::<StackedRatchet, MessengerLayerOrderedMessage<u64>>();
    let bob_active = Arc::new(AtomicBool::new(true));
    let (mut alice_tx, _alice_rx) = messenger(alice, Arc::new(AtomicBool::new(true))).split();
    // Held: a sender's drop also clears the flag.
    let (_bob_tx, mut bob_rx) = messenger(bob, bob_active.clone()).split();

    for seq in 0..SENT {
        alice_tx.send(seq).await.unwrap();
    }
    tokio::time::timeout(BOUND, async {
        while bob_rx.rx.len() < SENT as usize {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the burst reaches the receiver's stream");

    // What a virtual connection's drop does.
    bob_active.store(false, Ordering::SeqCst);
    let _ = bob_rx.manager.shutdown();

    let mut read = Vec::new();
    tokio::time::timeout(BOUND, async {
        while let Some(seq) = bob_rx.next().await {
            read.push(seq);
        }
    })
    .await
    .expect("the stream ends once its manager has halted");
    assert_eq!(
        read,
        (0..SENT).collect::<Vec<_>>(),
        "delivered all, in order"
    );
}
