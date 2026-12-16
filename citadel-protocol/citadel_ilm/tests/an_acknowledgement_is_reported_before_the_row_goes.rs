//! The layer above hears of every acknowledged message, even when it could not
//! take the report the first time.
//!
//! The ACK is the only evidence a message arrived and the queued row the only
//! record of which message it was. The row used to be cleared on the ACK with
//! nothing told, so a sender showed "sent" for ever about a message that had
//! been delivered. Now the report comes first, and a report that fails keeps
//! the row, which is reported again on a later cycle.

use async_trait::async_trait;
use intersession_layer_messaging::testing::{
    InMemoryBackend, InMemoryNetwork, TestMessage, TEST_LIMITS,
};
use intersession_layer_messaging::{AckReport, Backend, IlmOptions, MessageMetadata, Queues, ILM};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const ALICE: usize = 1;
const BOB: usize = 2;

/// Refuses the first `refuse` reports, then records what it is told.
struct Flaky {
    refuse: AtomicUsize,
    attempts: AtomicUsize,
    taken: Mutex<Vec<u8>>,
}

#[async_trait]
impl AckReport<TestMessage> for Flaky {
    async fn delivered(&self, account: usize, messages: &[TestMessage]) -> Result<(), String> {
        assert_eq!(account, BOB);
        self.attempts.fetch_add(1, Ordering::SeqCst);
        if self.refuse.load(Ordering::SeqCst) > 0 {
            self.refuse.fetch_sub(1, Ordering::SeqCst);
            return Err("the store is busy".into());
        }
        let mut taken = self.taken.lock().expect("lock");
        messages
            .iter()
            .for_each(|m| taken.extend_from_slice(m.contents()));
        Ok(())
    }
}

#[citadel_io::tokio::test]
async fn a_report_that_failed_is_made_again_before_the_row_goes() {
    let report = Arc::new(Flaky {
        refuse: AtomicUsize::new(1),
        attempts: AtomicUsize::new(0),
        taken: Mutex::new(Vec::new()),
    });
    let queues = Queues {
        limits: TEST_LIMITS,
        on_acknowledged: report.clone(),
        ..intersession_layer_messaging::testing::test_queues()
    };
    let network = InMemoryNetwork::<TestMessage>::new();
    let store = InMemoryBackend::<TestMessage>::new();
    let (sink, _) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let alice = ILM::new(
        store.clone(),
        sink,
        network.add_peer(ALICE).await,
        IlmOptions::LEGACY,
        queues,
    )
    .await
    .expect("alice");
    let (to_bob, _bob_app) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let _bob = ILM::new(
        InMemoryBackend::new(),
        to_bob,
        network.add_peer(BOB).await,
        IlmOptions::LEGACY,
        intersession_layer_messaging::testing::test_queues(),
    )
    .await
    .expect("bob");

    alice.send_to(BOB, vec![10]).await.expect("queued");

    let mut emptied = false;
    for _ in 0..50 {
        if store.get_pending_outbound().await.expect("read").is_empty() {
            emptied = true;
            break;
        }
        citadel_io::tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(emptied, "the message was never let go");
    assert!(
        report.attempts.load(Ordering::SeqCst) >= 2,
        "the refused report was not made again"
    );
    assert_eq!(
        *report.taken.lock().expect("lock"),
        vec![10],
        "the layer above never heard of the delivery"
    );
}
