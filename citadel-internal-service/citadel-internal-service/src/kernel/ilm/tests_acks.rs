//! What the account hears from its ILM: which chat messages the peer acknowledged, and why a
//! send was refused. Over the rig in tests.rs.

use super::*;
use crate::kernel::conversations::command::{self, Envelope};
use citadel_internal_service_types::MessageType;
use intersession_layer_messaging::{Delivery, FirstDevice, JoinPolicy, QueueLimits, Queues};

/// The conversation store behind an account's deliveries, over its test double.
pub(super) type Conversations = (
    crate::kernel::conversations::Engine,
    crate::kernel::conversations::engine_fake::FakeAgent,
);

pub(super) fn chat(id: &str) -> Vec<u8> {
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
        link_preview: None,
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
    let refused = refused.expect_err("the second send is refused at the cap");
    assert!(
        refused.starts_with("Not sent: 1 messages are waiting for one of this contact's devices"),
        "{refused}"
    );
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
    let port = wake_io::AgentWakePort::new(ALICE, alice.io.clone(), a.rosters.clone());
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

/// An invitation to a group, as the UI encodes its details, is reported waiting with its group, and
/// what is deposited for it is byte for byte what is deposited for a message: whoever carries the
/// wake, and the push service after them, cannot tell the two apart. A message in a group is not
/// here at all. Control: look for another command in `invited_to_group` → nothing is waiting.
#[tokio::test]
async fn an_invitation_waits_and_is_woken_for_exactly_as_a_message_is() {
    use super::wake::WakePort;
    let invitation = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/p2p_commands/group-invite-details.cbor"
    ))
    .expect("the fixture");
    let mut seen = Vec::new();
    for body in [chat("asleep"), invitation] {
        let (alice, bob) = pair();
        let (a, _b) = (host(&alice).await, host(&bob).await);
        let _unreachable_bob = std::mem::take(&mut *alice.io.peer_registry.lock());
        send(&a, BOB, &body).await;
        let port = wake_io::AgentWakePort::new(ALICE, alice.io.clone(), a.rosters.clone());
        let mut batches = wake::WakeBatches::default();
        wake::check(&mut batches, &port, Duration::ZERO).await;
        let waiting = port.unacked().await.expect("the queue is readable");
        let [waiting] = waiting.as_slice() else {
            panic!("one thing waits: {waiting:?}")
        };
        seen.push((
            waiting.invited_to.clone(),
            alice.io.mailbox.for_others.lock().clone(),
        ));
        if let Some(group) = &waiting.invited_to {
            let kept = port.invite_wakes().await.expect("readable");
            assert!(!kept.allows(BOB, group, port.now_ms()), "not kept");
        }
    }
    let [(message, for_message), (invitation, for_invitation)] = seen.as_slice() else {
        unreachable!()
    };
    assert_eq!(message.as_deref(), None);
    assert_eq!(
        invitation.as_deref(),
        Some("1001:340282366920938463463374607431768211455")
    );
    assert_eq!(for_message.len(), 1);
    assert_eq!(for_invitation, for_message);
}

/// Bob's agent has no window open. A frame only a window can act on (a document chat's sync) is
/// kept for one instead of refused, so ILM is not held behind it and the chat message after it
/// is acknowledged: Alice's message reaches "delivered".
/// Control: `io.publish(...) > 0` back in conversations/inbound.rs → no acknowledgement.
#[tokio::test]
async fn a_chat_message_behind_a_frame_for_a_window_is_delivered_with_no_window_open() {
    use crate::kernel::conversations::cbor::Value;
    use crate::kernel::conversations::engine_fake::FakeAgent as Store;
    let (mut alice, bob) = pair();
    let store = Store::with_window();
    store.windows.store(false, Ordering::SeqCst);
    *bob.io.conversations.lock() = Some(Arc::new((Default::default(), store)));
    let (a, _b) = (host(&alice).await, host(&bob).await);
    let sync = Value::object(vec![
        ("type", Value::text("CdocChatSync")),
        (
            "payload",
            Value::object(vec![("document_id", Value::text("d1"))]),
        ),
    ])
    .encode();
    send(&a, BOB, &sync).await;
    send(&a, BOB, &chat("after-the-sync")).await;
    let (peer, ids) = citadel_io::time::timeout(PATIENCE, alice.acked.recv())
        .await
        .expect("the chat message was never acknowledged")
        .expect("channel open");
    assert_eq!((peer, ids), (BOB, vec!["after-the-sync".to_string()]));
}
