//! A manager says how many of its rekey rounds in a row have failed, and a round that completes
//! clears the count.
//!
//! In CI (files-without-an-installed-agent, run 50457724214) nothing the installed agent sent the
//! page was acted on: its rounds timed out at 60 s, again and again, while the connection stayed
//! up and every message waited. Each failed round reset and retried; nothing said the link was
//! dead. The count is what lets the connection's owner end such a link (`proto::peer::dead_link`).
//! The test cuts everything Alice sends, so each round Bob opens fails on Alice's side, then
//! restores the link and runs a round to completion.

use super::tests::{setup_endpoint_containers, TestRatchetManager, TEST_PSKS};
use super::{RatchetManager, RatchetManagerSink, RatchetManagerStream, RatchetMessage};
use crate::ratchets::stacked::StackedRatchet;
use citadel_io::tokio;
use citadel_types::crypto::{EncryptionAlgorithm, KemAlgorithm, SecurityLevel};
use futures::channel::mpsc::{unbounded, SendError, UnboundedReceiver, UnboundedSender};
use futures::StreamExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

type Manager = TestRatchetManager<StackedRatchet, u64>;

fn manager(
    container: crate::endpoint_crypto_container::PeerSessionCrypto<StackedRatchet>,
    out: UnboundedSender<RatchetMessage<u64>>,
    inbound: UnboundedReceiver<RatchetMessage<u64>>,
) -> Manager {
    RatchetManager::new(
        Box::new(out) as Box<dyn RatchetManagerSink<u64, Error = SendError>>,
        Box::new(inbound) as Box<dyn RatchetManagerStream<u64>>,
        container,
        TEST_PSKS,
    )
}

/// Carries what one side sends to the other, unless `cut`.
fn wire(
    mut from: UnboundedReceiver<RatchetMessage<u64>>,
    to: UnboundedSender<RatchetMessage<u64>>,
    cut: Arc<AtomicBool>,
) {
    let _carrier = tokio::spawn(async move {
        while let Some(message) = from.next().await {
            if !cut.load(Ordering::SeqCst) && to.unbounded_send(message).is_err() {
                return;
            }
        }
    });
}

/// Paused clock: each wait is virtual time, far past the 60 s round deadline.
const ROUND_BOUND: Duration = Duration::from_secs(600);

#[tokio::test(flavor = "current_thread", start_paused = true)]
async fn failed_rounds_are_counted_in_a_row_and_a_completed_round_clears_them() {
    citadel_logging::setup_log();
    let (alice_container, bob_container) = setup_endpoint_containers::<StackedRatchet>(
        SecurityLevel::Standard,
        EncryptionAlgorithm::AES_GCM_256,
        KemAlgorithm::MlKem768Fips203,
    );
    let (alice_out, alice_sent) = unbounded();
    let (to_alice, alice_in) = unbounded();
    let (bob_out, bob_sent) = unbounded();
    let (to_bob, bob_in) = unbounded();
    let alice_cut = Arc::new(AtomicBool::new(true));
    wire(alice_sent, to_bob, alice_cut.clone());
    wire(bob_sent, to_alice, Arc::new(AtomicBool::new(false)));
    let alice = manager(alice_container, alice_out, alice_in);
    let bob = manager(bob_container, bob_out, bob_in);
    let mut failed = alice.failed_rounds_in_a_row();
    assert_eq!(*failed.borrow(), 0);

    for in_a_row in 1..=2u32 {
        // Alice answers Bob's round; the answer never arrives, and her round times out.
        let _ = bob.trigger_rekey(false).await;
        let counted = tokio::time::timeout(ROUND_BOUND, failed.wait_for(|n| *n >= in_a_row))
            .await
            .map(|seen| *seen.unwrap());
        assert_eq!(
            counted,
            Ok(in_a_row),
            "round {in_a_row} was not counted once"
        );
        // Past Bob's own abandonment of the round Alice never answered.
        tokio::time::sleep(Duration::from_secs(300)).await;
    }

    alice_cut.store(false, Ordering::SeqCst);
    let version = alice.session_crypto_state.latest_usable_version();
    let _ = alice.trigger_rekey(true).await;
    let cleared = tokio::time::timeout(ROUND_BOUND, failed.wait_for(|n| *n == 0))
        .await
        .map(|seen| *seen.unwrap());
    assert_eq!(
        cleared,
        Ok(0),
        "a completed round left its failures counted"
    );
    assert!(alice.session_crypto_state.latest_usable_version() > version);
}
