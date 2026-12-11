//! The cases, over the rig in tests.rs.

use super::*;

#[tokio::test]
async fn a_message_crosses_between_two_agent_hosted_ilms_once_and_in_order() {
    let (mut alice, mut bob) = pair();
    let (a, b) = (host(&alice).await, host(&bob).await);

    for body in [b"one".as_slice(), b"two", b"three"] {
        send(&a, BOB, body).await;
    }
    for expected in [b"one".as_slice(), b"two", b"three"] {
        let got = next(&mut bob.delivered).await;
        assert_eq!(got.message, expected, "out of order or altered");
        assert_eq!((got.cid, got.peer_cid), (BOB, ALICE));
    }
    send(&b, ALICE, b"reply").await;
    assert_eq!(next(&mut alice.delivered).await.message, b"reply");
    assert!(
        citadel_io::time::timeout(Duration::from_millis(1500), bob.delivered.recv())
            .await
            .is_err(),
        "a message was delivered twice"
    );
}

/// No window attached: delivery is refused, the message is kept (and not
/// acknowledged), and it arrives the moment someone can take it.
#[tokio::test]
async fn a_message_nobody_can_take_yet_is_kept_not_lost() {
    let (alice, mut bob) = pair();
    let a = host(&alice).await;
    host(&bob).await;
    bob.io.accepts.store(false, Ordering::SeqCst);

    send(&a, BOB, b"while away").await;
    assert!(
        citadel_io::time::timeout(Duration::from_millis(1500), bob.delivered.recv())
            .await
            .is_err(),
        "delivered although nobody could take it"
    );
    bob.io.accepts.store(true, Ordering::SeqCst);
    assert_eq!(next(&mut bob.delivered).await.message, b"while away");
}

/// What an earlier ILM for the account left queued under the account's keys is
/// picked up and sent by the next one. A browser's ILM writes those same keys
/// through the same backend (the connector's `through_any_channel` tests), so
/// this is the hand-over from a browser to the agent: nothing is lost.
#[tokio::test]
async fn a_new_host_sends_what_an_earlier_one_left_queued() {
    let (alice, mut bob) = pair();
    host(&bob).await;
    // Bob is unreachable while the first ILM runs: its frames go nowhere.
    let reachable_bob = std::mem::take(&mut *alice.io.peer_registry.lock());
    {
        let first = host(&alice).await;
        send(&first, BOB, b"queued, never sent").await;
    }
    alice.registry.stop(ALICE);
    let pending =
        CitadelWorkspaceBackend::with_channel(ALICE, channel::AgentChannel::new(alice.io.clone()))
            .get_pending_outbound()
            .await
            .expect("the account's store is readable");
    assert_eq!(pending.len(), 1, "the message was not left queued");
    assert!(
        bob.delivered.try_recv().is_err(),
        "it reached Bob before the hand-over"
    );

    *alice.io.peer_registry.lock() = reachable_bob;
    host(&alice).await;
    assert_eq!(
        next(&mut bob.delivered).await.message,
        b"queued, never sent"
    );
}

#[tokio::test]
async fn one_ilm_per_account() {
    let (alice, _bob) = pair();
    let first = host(&alice).await;
    let again = host(&alice).await;
    assert!(
        Arc::ptr_eq(&first, &again),
        "a second ILM was started for one account"
    );
    alice.registry.stop(ALICE);
    assert!(!alice.registry.is_hosted(ALICE));
    let fresh = host(&alice).await;
    assert!(!Arc::ptr_eq(&first, &fresh));
}

/// Raw traffic (Yjs, the plain messaging service) is not the ILM's: the notification comes
/// back untouched for the raw path.
#[tokio::test]
async fn what_is_not_an_ilm_frame_is_handed_back() {
    let (alice, _bob) = pair();
    let raw = MessageNotification {
        message: b"yjs update".to_vec(),
        cid: ALICE,
        peer_cid: BOB,
        request_id: None,
    };
    let handed_back = |result: Result<(), MessageNotification>| match result {
        Err(n) => n.message == raw.message && n.cid == raw.cid,
        Ok(()) => false,
    };
    assert!(handed_back(alice.registry.feed(raw.clone())), "unhosted");
    host(&alice).await;
    assert!(handed_back(alice.registry.feed(raw.clone())), "not a frame");
}

/// An account's ILM stops while its records move between agents, and a peer's acks go on
/// arriving: a window shown one would take it for what the peer wrote.
#[tokio::test]
async fn an_ilm_frame_is_no_windows_even_while_its_account_has_no_ilm() {
    use citadel_internal_service_connector::messenger::wire::WireWrapper;
    let (alice, _bob) = pair();
    let frame = WireWrapper::Message {
        source: BOB,
        destination: ALICE,
        message_id: 7,
        contents: b"hello".to_vec(),
    };
    let arrived = MessageNotification {
        message: bincode2::serialize(&frame).unwrap(),
        cid: ALICE,
        peer_cid: BOB,
        request_id: None,
    };
    assert!(!alice.registry.is_hosted(ALICE));
    assert!(alice.registry.feed(arrived).is_ok());
}

/// Two agent-hosted ILMs tell each other, over the real wire encoding, that they read
/// internal HTTP; a browser-hosted ILM's options never say so.
#[tokio::test]
async fn agent_hosted_ilms_learn_that_each_other_carries_internal_http() {
    use citadel_internal_service_connector::messenger::ACCOUNT_ILM_OPTIONS;
    const { assert!(registry::AGENT_ILM_OPTIONS.internal_http) };
    const { assert!(!ACCOUNT_ILM_OPTIONS.internal_http) };

    let (mut alice, mut bob) = pair();
    let (a, b) = (host(&alice).await, host(&bob).await);
    assert!(!a.peer_capabilities(BOB).carries_internal_http());
    for _ in 0..3 {
        send(&a, BOB, b"ping").await;
        next(&mut bob.delivered).await;
        send(&b, ALICE, b"pong").await;
        next(&mut alice.delivered).await;
    }
    let deadline = citadel_io::time::Instant::now() + Duration::from_secs(3);
    while !(a.peer_capabilities(BOB).carries_internal_http()
        && b.peer_capabilities(ALICE).carries_internal_http())
    {
        assert!(
            citadel_io::time::Instant::now() < deadline,
            "the advertisement never arrived"
        );
        citadel_io::time::sleep(Duration::from_millis(20)).await;
    }
}

/// The scratchpad has no peer: a message addressed to the account's own CID is refused by the
/// host ("Cannot send message to self") before ILM queues anything, so nothing is kept to be
/// retried at that CID through the server. The conversation engine never asks (`to_peer`);
/// this pins the layer beneath it.
#[tokio::test]
async fn a_message_to_your_own_account_is_refused_and_never_queued() {
    let (alice, _bob) = pair();
    let a = host(&alice).await;
    let refused = a
        .send(
            ALICE,
            Uuid::new_v4(),
            b"a note to self".to_vec(),
            SecurityLevel::Standard,
            None,
        )
        .await;
    assert!(
        refused.is_err(),
        "a message to the account itself was accepted"
    );
    let pending =
        CitadelWorkspaceBackend::with_channel(ALICE, channel::AgentChannel::new(alice.io.clone()))
            .get_pending_outbound()
            .await
            .expect("the account's store is readable");
    assert!(pending.is_empty(), "a message to itself was queued");
}

/// Bob's link moves from his first device to his second, which numbers its messages from its
/// own store. Each device is its own conversation, so the second device's first message is not
/// held behind the first device's frontier, and Alice's reply goes to the device her link
/// reaches. Control: have `IlmHost::arrived_over` name `FIRST_DEVICE` for every link → the
/// second device's message is held as a gap and never delivered.
#[tokio::test]
async fn a_conversation_follows_the_peers_device() {
    let (mut alice, bob_1) = pair();
    let a = host(&alice).await;
    let b1 = host(&bob_1).await;
    send(&b1, ALICE, b"from bob's first device").await;
    assert_eq!(
        next(&mut alice.delivered).await.message,
        b"from bob's first device"
    );
    // Bob's first device goes away: its ILM stops and its link is gone.
    bob_1.registry.stop(BOB);
    drop(b1);
    *bob_1.io.peer_registry.lock() = Weak::new();

    let mut bob_2 = account(BOB, ALICE);
    *bob_2.io.peer_registry.lock() = Arc::downgrade(&alice.registry);
    *alice.io.peer_registry.lock() = Arc::downgrade(&bob_2.registry);
    *alice.io.peer_device.lock() = [2; 16];
    let b2 = host(&bob_2).await;
    send(&b2, ALICE, b"from bob's second device").await;
    assert_eq!(
        next(&mut alice.delivered).await.message,
        b"from bob's second device"
    );
    send(&a, BOB, b"reply").await;
    assert_eq!(next(&mut bob_2.delivered).await.message, b"reply");
}
