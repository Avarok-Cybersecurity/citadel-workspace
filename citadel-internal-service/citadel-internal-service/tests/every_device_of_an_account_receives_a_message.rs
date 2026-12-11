//! Two devices of one account signed in at once, each its own C2S session on a real Citadel
//! server that hosts the mailbox, each the device the SDK admitted it as
//! (`ConnectSuccess::device`): the laptop with its password (`FIRST_DEVICE`), the phone with its
//! enrolment. Bob's PeerConnect rings both and the laptop's accept binds the P2P route; the
//! phone is told it was answered on another device. One message from Bob's messenger then
//! reaches the laptop over that P2P channel (`Route::Direct`) and the phone by the server's
//! forward (`Route::Forward`); with both signed out, it is deposited in each device's own box.
//! Once the laptop publishes a revocation of the phone, the phone's session ends and its box
//! goes (`NodeResult::DevicesRevoked`), while the laptop keeps receiving.
//!
//! NOT covered here, so this is not a full-stack proof: the agent's `InternalServiceRequest`
//! path to the mailbox (the agent messenger over a session's server path, R5, owned by the R3/R4
//! lane). The messengers here sit directly on the SDK channels. Device-targeted P2P channels, one
//! per device, are out of scope by design: one PeerConnect binds one device, and the account's
//! other devices are reached through the server.
//!
//! Controls: make `MailboxKernel` ignore `DevicesRevoked` → the phone's box survives the
//! revocation; build its session device from `[0; 16]` instead of `ConnectSuccess::device` → both
//! sessions are one device to the mailbox and Bob's message reaches only one.

use crate::device_mailbox_support;
// Only the server half and the C2S path: the single-device sign-in is the R3 tests'.
use crate::mailbox_support;

use citadel_internal_service_test_common as common;
use citadel_multipath::messenger::{Outcome, Route};
use citadel_multipath::PathId;
use citadel_sdk::prelude::*;
use citadel_user::device_cert::FIRST_DEVICE;
use device_mailbox_support::messengers::*;
use device_mailbox_support::*;
use mailbox_support::{service, until_offline, MailboxKernel};

#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn every_device_of_an_account_receives_a_message_and_a_revoked_one_stops() {
    citadel_sdk::logging::setup_log();
    let svc = service();
    let (server, addr) =
        common::server_test_node_skip_cert_verification(MailboxKernel(svc.clone()), |_| {});
    tokio::spawn(server);
    let tag = &uuid::Uuid::new_v4().to_string()[..8];
    let (alice, bob) = (format!("alice-md-{tag}"), format!("bob-md-{tag}"));
    let (mut laptop_c, mut phone_c) = (
        client(BackendType::InMemory).await,
        client(BackendType::InMemory).await,
    );
    let bob_c = client(BackendType::InMemory).await;
    register(&laptop_c, addr, &alice).await;
    register(&bob_c, addr, &bob).await;
    let laptop = with_password(&laptop_c, &alice).await;
    let bob_s = with_password(&bob_c, &bob).await;
    assert_eq!(
        laptop.device.device, FIRST_DEVICE,
        "a password sign-in is the first device"
    );
    let (a, b) = tokio::join!(
        async {
            laptop
                .conn
                .propose_target(laptop.conn.cid, bob.clone())
                .await?
                .register_to_peer()
                .await
        },
        async {
            bob_s
                .conn
                .propose_target(bob_s.conn.cid, alice.clone())
                .await?
                .register_to_peer()
                .await
        },
    );
    assert!(
        a.expect("alice registers bob").is_accepted()
            && b.expect("bob registers alice").is_accepted()
    );

    let phone_sign_in = enrol_phone(&laptop, &phone_c, addr, &alice).await;
    let phone = as_device(&phone_c, &alice, phone_sign_in.clone()).await;
    let (laptop_dev, phone_dev, bob_dev) = (laptop.device, phone.device, bob_s.device);
    assert_eq!(
        (phone_dev.cid, phone_dev.device),
        (laptop_dev.cid, PHONE),
        "both of alice's devices are signed in"
    );

    // Bob's PeerConnect rings both devices; the laptop's accept binds the route.
    let target = bob_s
        .conn
        .find_target(bob_s.conn.cid, alice.clone())
        .await
        .expect("alice");
    let dial =
        target.connect_to_peer_custom(default_session_security_settings(), UdpMode::Disabled, None);
    let (dialled, laptop_channel) = tokio::join!(dial, async {
        let offer = next_where(&mut laptop_c.events, "the ring on the laptop", ring).await;
        let _ = next_where(&mut phone_c.events, "the ring on the phone", ring).await;
        let accepted =
            citadel_sdk::responses::peer_connect(offer, true, &laptop_c.remote, None).await;
        accepted.expect("the laptop accepts");
        next_where(&mut laptop_c.events, "the laptop's channel", |e| match e {
            NodeResult::PeerChannelCreated(created) => Some(*created.channel),
            _ => None,
        })
        .await
    });
    let told = next_where(&mut phone_c.events, "the phone told", answered_elsewhere).await;
    assert_eq!(told, ANSWERED_ELSEWHERE);

    let (laptop_k, phone_k) = (Kept::default(), Kept::default());
    let (laptop_conn, mut laptop_n) = open(laptop, &laptop_k, 1).await;
    laptop_n.add_peer(peer_of(laptop_channel, bob_dev));
    let (phone_conn, mut phone_n) = open(phone, &phone_k, 2).await;
    let (_bob_conn, mut bob_n) = open(bob_s, &Kept::default(), 3).await;
    bob_n.add_peer(peer_of(
        dialled.expect("bob's dial binds").channel,
        laptop_dev,
    ));

    let live = send(&mut bob_n, laptop_dev, b"live").await;
    let expected = [
        (laptop_dev, Outcome::Sent(Route::Direct)),
        (phone_dev, Outcome::Sent(Route::Forward)),
    ];
    assert_eq!(
        live, expected,
        "one message: direct to the bound device, forwarded to the other"
    );
    assert_eq!(
        over(&mut laptop_n, PathId::Peer(bob_dev)).await,
        [b"live".to_vec()]
    );
    assert_eq!(over(&mut phone_n, PathId::Server).await, [b"live".to_vec()]);

    // Both sign out; the P2P channel went with the laptop's session.
    laptop_conn
        .disconnect()
        .await
        .expect("the laptop signs out");
    phone_conn.disconnect().await.expect("the phone signs out");
    drop((laptop_n, phone_n, bob_n.remove_peer(laptop_dev)));
    until_offline(&svc, laptop_dev).await;
    until_offline(&svc, phone_dev).await;
    for (_, outcome) in send(&mut bob_n, laptop_dev, b"held").await {
        assert!(matches!(outcome, Outcome::Stored(_)), "{outcome:?}");
    }
    assert_eq!(
        (
            svc.store.len(laptop_dev).unwrap(),
            svc.store.len(phone_dev).unwrap()
        ),
        (1, 1)
    );

    let (laptop_conn, mut laptop_n) =
        open(with_password(&laptop_c, &alice).await, &laptop_k, 4).await;
    let (_phone_conn, _phone_n) = open(
        as_device(&phone_c, &alice, phone_sign_in).await,
        &phone_k,
        5,
    )
    .await;
    let taken = laptop_n
        .fetch_mailbox()
        .await
        .expect("the laptop takes its box");
    assert_eq!(bodies(&taken), [b"held".to_vec()]);
    laptop_n.commit(&taken.received).await.expect("committed");

    // The phone is revoked while signed in, its deposit still held.
    assert_eq!(revoke_phone(&laptop_conn).await, vec![PHONE]);
    let alice_cid = laptop_dev.cid.0;
    next_where(
        &mut phone_c.events,
        "the phone's session ending",
        |e| match e {
            NodeResult::Disconnect(dc) if dc.cid_opt == Some(alice_cid) => Some(()),
            _ => None,
        },
    )
    .await;
    until_offline(&svc, phone_dev).await;
    until_directory(&svc, laptop_dev, &[laptop_dev]).await;
    assert_eq!(
        svc.store.len(phone_dev).unwrap(),
        0,
        "the phone's box went with its message"
    );

    let after = send(&mut bob_n, laptop_dev, b"after").await;
    assert_eq!(after, [(laptop_dev, Outcome::Sent(Route::Forward))]);
    assert_eq!(
        over(&mut laptop_n, PathId::Server).await,
        [b"after".to_vec()]
    );
}
