//! Two devices of one account, each signed in on its own C2S session (`session_device(cid,
//! device)`): each has its own box, so a message fanned out to both (one envelope per device,
//! as `Messenger::send` addresses them) reaches both, live or deposited, and revoking one
//! (`KernelMailbox::revoke`, what `NodeResult::DevicesRevoked` calls) takes only that one's box.

mod mailbox_support;

use citadel_multipath::path::{Batch, ForwardOutcome};
use citadel_multipath::server::{Answer, Conversation, MailboxLimits, Op, Refusal, ServerFrame};
use citadel_multipath::{Cursor, DeviceId};
use citadel_sdk::prelude::device_cert::FIRST_DEVICE;
use citadel_workspace_server_kernel::kernel::mailbox::{
    answer, session_device, KernelMailbox, SessionMailbox,
};
use mailbox_support::{env, key, server_identity, Recording, QUOTA};
use std::sync::Arc;

/// Test values; a certified key is about 9 KB.
const LIMITS: MailboxLimits = MailboxLimits {
    max_ttl_ms: 60_000,
    max_key_bytes: 16_384,
    max_take: 16,
    quota: QUOTA,
};
const BOB: u64 = 2;
const LAPTOP: [u8; 16] = FIRST_DEVICE;
const PHONE: [u8; 16] = [7; 16];

fn bob(device: [u8; 16]) -> DeviceId {
    session_device(BOB, device)
}

fn alices_device() -> DeviceId {
    session_device(1, FIRST_DEVICE)
}

async fn call(session: &SessionMailbox, op: Op) -> Result<Answer, Refusal> {
    let frame = ServerFrame::Request { id: 1, op }.encode();
    let reply = answer(Some(session), &frame, true)
        .await
        .expect("a server frame");
    match ServerFrame::decode(&reply[0]).expect("a reply") {
        ServerFrame::Reply { answer, .. } => answer,
        other => panic!("{other:?}"),
    }
}

async fn signed_in(mailbox: &KernelMailbox, device: DeviceId) -> SessionMailbox {
    let session = mailbox.open("bob", device);
    let published = call(&session, Op::Publish { key: key(device) }).await;
    assert_eq!(published, Ok(Answer::Published));
    session
}

/// Alice's message `n`, sent to every device of Bob's: one envelope each.
async fn fan_out(from: &SessionMailbox, n: u8) -> Vec<Result<Answer, Refusal>> {
    let mut outcomes = Vec::new();
    for device in [LAPTOP, PHONE] {
        let to = bob(device);
        let op = Op::Forward {
            to,
            env: env(alices_device(), to, n),
            conversation: Conversation::Direct,
        };
        outcomes.push(call(from, op).await);
    }
    outcomes
}

async fn taken(session: &SessionMailbox) -> usize {
    let op = Op::Take {
        after: Cursor(0),
        max: 10,
    };
    match call(session, op).await {
        Ok(Answer::Taken(Batch(items))) => items.len(),
        other => panic!("{other:?}"),
    }
}

fn setup() -> (KernelMailbox, SessionMailbox) {
    let keys = mailbox_support::identities::published_for(&[1, BOB]);
    let mailbox = KernelMailbox::new(
        Arc::new(Recording::new(QUOTA)),
        LIMITS,
        keys,
        server_identity(),
    );
    let alice = mailbox.open("alice", alices_device());
    (mailbox, alice)
}

#[tokio::test]
async fn both_devices_receive_the_same_message_live_and_from_their_mailboxes() {
    let (mailbox, alice) = setup();
    let mut laptop = Some(signed_in(&mailbox, bob(LAPTOP)).await);
    let mut phone = Some(signed_in(&mailbox, bob(PHONE)).await);
    let live = Ok(Answer::Forwarded(ForwardOutcome::Forwarded));
    assert_eq!(fan_out(&alice, 1).await, [live.clone(), live]);
    for (device, session) in [(LAPTOP, &mut laptop), (PHONE, &mut phone)] {
        let frame = SessionMailbox::next_forwarded(session).await.expect("live");
        let arrived = ServerFrame::decode(&frame);
        assert_eq!(
            arrived,
            Ok(ServerFrame::Forwarded(env(alices_device(), bob(device), 1)))
        );
    }

    drop((laptop, phone));
    for outcome in fan_out(&alice, 2).await {
        assert!(
            matches!(outcome, Ok(Answer::Forwarded(ForwardOutcome::Stored(_)))),
            "{outcome:?}"
        );
    }
    for device in [LAPTOP, PHONE] {
        let back = mailbox.open("bob", bob(device));
        assert_eq!(
            taken(&back).await,
            1,
            "each device's box holds its own copy"
        );
    }
}

#[tokio::test]
async fn a_revoked_device_loses_its_mailbox_and_the_other_keeps_receiving() {
    let (mailbox, alice) = setup();
    drop(signed_in(&mailbox, bob(LAPTOP)).await);
    drop(signed_in(&mailbox, bob(PHONE)).await);
    fan_out(&alice, 1).await;

    mailbox.revoke(BOB, &[PHONE]).await.expect("revoked");

    let [to_laptop, to_phone] = <[_; 2]>::try_from(fan_out(&alice, 2).await).unwrap();
    assert!(
        matches!(to_laptop, Ok(Answer::Forwarded(ForwardOutcome::Stored(_)))),
        "{to_laptop:?}"
    );
    assert!(
        to_phone.is_err(),
        "a revoked device takes no deposit: {to_phone:?}"
    );
    let laptop = mailbox.open("bob", bob(LAPTOP));
    assert_eq!(taken(&laptop).await, 2, "the laptop keeps both messages");
    let phone = mailbox.open("bob", bob(PHONE));
    assert_eq!(
        taken(&phone).await,
        0,
        "the phone's box went with its message"
    );
}

#[tokio::test]
async fn an_account_that_is_gone_leaves_no_device_and_no_mail() {
    let (mailbox, alice) = setup();
    drop(signed_in(&mailbox, bob(LAPTOP)).await);
    drop(signed_in(&mailbox, bob(PHONE)).await);
    fan_out(&alice, 1).await;

    mailbox.forget_account(BOB).await.expect("forgotten");

    for outcome in fan_out(&alice, 2).await {
        assert!(outcome.is_err(), "no box is left to take it: {outcome:?}");
    }
    for device in [LAPTOP, PHONE] {
        let back = mailbox.open("bob", bob(device));
        assert_eq!(taken(&back).await, 0);
    }
}
