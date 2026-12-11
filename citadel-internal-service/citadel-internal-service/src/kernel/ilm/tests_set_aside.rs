//! A queued message the store cannot read is not lost in silence (set_aside.rs).

use super::*;

#[tokio::test]
async fn an_unreadable_outbound_row_is_reported_for_its_peer_when_the_ilm_starts() {
    let (alice, _bob) = pair();
    alice.io.store.lock().insert(
        format!("outbound_messages-{ALICE}-{BOB}-5"),
        b"torn".to_vec(),
    );

    host(&alice).await;

    assert_eq!(
        *alice.io.set_aside.lock(),
        vec![(QueueKind::Outbound, Some(BOB))]
    );
}

#[test]
fn the_sender_is_told_whom_the_lost_message_was_for() {
    let failure = set_aside::undelivered_notice(ALICE, QueueKind::Outbound, Some("bob".into()))
        .expect("an outbound loss is told");
    assert_eq!(failure.cid, ALICE);
    assert_eq!(failure.request_id, None);
    assert_eq!(
        failure.message,
        "A message to bob could not be delivered. Check your recent messages to them and send again if needed."
    );
}

#[test]
fn with_no_name_the_notice_still_says_a_message_was_lost() {
    let failure = set_aside::undelivered_notice(ALICE, QueueKind::Outbound, None).expect("told");
    assert!(failure
        .message
        .starts_with("A message you sent could not be delivered."));
}

#[test]
fn an_unreadable_inbound_row_tells_the_receiver_nothing() {
    assert!(set_aside::undelivered_notice(ALICE, QueueKind::Inbound, Some("bob".into())).is_none());
}
