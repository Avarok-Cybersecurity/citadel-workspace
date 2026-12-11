//! What the account hears from its ILM: which chat messages the peer acknowledged, and why a
//! send was refused. Over the rig in tests.rs.

use super::refusal::PEER_BACKLOG;
use super::*;
use crate::kernel::conversations::command::{self, Envelope};
use citadel_internal_service_types::MessageType;
use intersession_layer_messaging::{Delivery, FirstDevice, JoinPolicy, QueueLimits, Queues};

fn chat(id: &str) -> Vec<u8> {
    let envelope = Envelope {
        sender_cid: ALICE,
        recipient_cid: BOB,
        message_id: id.into(),
        index: 1.0,
        reply_to: None,
        mentions: None,
        attachments: None,
        message_type: MessageType::Text,
        document_id: None,
        document_title: None,
    };
    command::messaging_layer(command::message_layer("Sup?", 5.0), &envelope)
}

#[tokio::test]
async fn the_peers_acknowledgement_of_a_chat_message_reaches_the_account() {
    let (mut alice, bob) = pair();
    let (a, _b) = (host(&alice).await, host(&bob).await);
    // Not a chat message: acknowledged by ILM, reported as nothing.
    send(&a, BOB, b"raw").await;
    send(&a, BOB, &chat("sup")).await;
    let (peer, ids) = citadel_io::time::timeout(PATIENCE, alice.acked.recv())
        .await
        .expect("no acknowledgement reached the account")
        .expect("channel open");
    assert_eq!((peer, ids), (BOB, vec!["sup".to_string()]));
}

#[tokio::test]
async fn a_send_past_the_cap_is_refused_with_a_reason_a_person_can_read() {
    // Bob is not hosted, so nothing is ever acknowledged and the queue only grows.
    let (alice, _bob) = pair();
    let rosters = roster_io::Rosters::start(ALICE, alice.io.clone(), QUICK.roster_refresh)
        .await
        .expect("rosters");
    let queues = Queues {
        limits: QueueLimits::new(1, 8, Duration::from_secs(3600)).expect("limits"),
        on_acknowledged: Arc::new(acks::ReportAcks {
            cid: ALICE,
            io: alice.io.clone(),
        }),
        delivery: Delivery {
            directory: rosters.clone(),
            policy: Arc::new(FirstDevice),
            join: JoinPolicy::PendingOnly,
        },
        numbering: Default::default(),
    };
    let a = host::IlmHost::start_with(ALICE, alice.io.clone(), rosters, queues, QUICK)
        .await
        .expect("the ILM starts");
    send(&a, BOB, &chat("first")).await;
    let refused = a
        .send(
            BOB,
            Uuid::new_v4(),
            chat("second"),
            SecurityLevel::Standard,
            None,
        )
        .await;
    assert_eq!(refused, Err(PEER_BACKLOG.to_string()));
}

/// The agent's wake port over a real ILM: a chat message Bob never acknowledges is what it
/// reports waiting, nothing else is, and a wake is deposited for Bob's account, not Alice's.
/// Control: drop the chat filter in `wake_io::unacked_messages` → the raw frame is reported too.
#[tokio::test]
async fn what_waits_unacknowledged_is_the_chat_message_and_its_wake_goes_to_the_member() {
    use super::wake::{WakePort, WAKE_BODY, WAKE_TTL_MS};
    let (alice, mut bob) = pair();
    let (a, _b) = (host(&alice).await, host(&bob).await);
    let reachable_bob = std::mem::take(&mut *alice.io.peer_registry.lock());
    send(&a, BOB, b"raw").await;
    send(&a, BOB, &chat("asleep")).await;
    let port = wake_io::AgentWakePort::new(ALICE, alice.io.clone());
    let waiting = port.unacked().await.expect("the queue is readable");
    assert_eq!(waiting.iter().map(|w| w.member).collect::<Vec<_>>(), [BOB]);
    assert!(
        waiting[0].queued_at_ms <= port.now_ms(),
        "stamped on another clock"
    );

    port.wake(BOB).await.expect("deposited");
    let deposits = alice.io.mailbox.for_others.lock().clone();
    // Control: deposit the wake with no TTL (wake_io.rs) -> it is sent until acknowledged, and a
    // server that drops it unread is handed it again: a reminder push a day.
    assert_eq!(deposits, [(BOB, WAKE_BODY.to_vec(), Some(WAKE_TTL_MS))]);

    *alice.io.peer_registry.lock() = reachable_bob;
    let _ = next(&mut bob.delivered).await;
    let acked = async {
        while !port.unacked().await.expect("readable").is_empty() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    };
    citadel_io::time::timeout(PATIENCE, acked)
        .await
        .expect("still waiting after Bob acknowledged");
}
