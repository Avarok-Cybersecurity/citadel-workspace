//! The mailbox on members' C2S sessions (`kernel::mailbox`): a forward reaches a live session and
//! becomes a deposit for an offline one, the host is told of a deposit only when its device is
//! offline and of every ack, a device that signs in again replaces its older session, and a
//! server with no mailbox, or a session over its rate, is refused in a typed reply.

mod mailbox_support;

use citadel_multipath::path::{Batch, ForwardOutcome};
use citadel_multipath::server::{Answer, Conversation, MailboxLimits, Op, Refusal, ServerFrame};
use citadel_multipath::{Cursor, DeviceId};
use citadel_sdk::prelude::device_cert::FIRST_DEVICE;
use citadel_workspace_server_kernel::kernel::mailbox::{
    answer, session_device, KernelMailbox, SessionMailbox,
};
use mailbox_support::{dev, env, key, server_identity, Recording, Told, QUOTA};
use std::sync::Arc;

/// Test values; a certified key is about 9 KB.
const LIMITS: MailboxLimits = MailboxLimits {
    max_ttl_ms: 60_000,
    max_key_bytes: 16_384,
    max_take: 16,
    quota: QUOTA,
};

fn mailbox() -> (KernelMailbox, Arc<Recording>) {
    let host = Arc::new(Recording::new(QUOTA));
    let keys = mailbox_support::identities::published_for(&[1, 2]);
    (
        KernelMailbox::new(host.clone(), LIMITS, keys, server_identity()),
        host,
    )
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

async fn signed_in(mailbox: &KernelMailbox, user: &str, device: DeviceId) -> SessionMailbox {
    let session = mailbox.open(user, device);
    let published = call(&session, Op::Publish { key: key(device) }).await;
    assert_eq!(published, Ok(Answer::Published));
    session
}

fn forward(to: DeviceId, n: u8, conversation: Conversation) -> Op {
    Op::Forward {
        to,
        env: env(dev(1), to, n),
        conversation,
    }
}

#[tokio::test]
async fn a_forward_reaches_a_live_session_and_tells_the_host_nothing() {
    let (mailbox, host) = mailbox();
    let mut bob = Some(signed_in(&mailbox, "bob", dev(2)).await);
    let alice = mailbox.open("alice", session_device(1, FIRST_DEVICE));
    let outcome = call(&alice, forward(dev(2), 1, Conversation::Direct)).await;
    assert_eq!(outcome, Ok(Answer::Forwarded(ForwardOutcome::Forwarded)));
    let frame = SessionMailbox::next_forwarded(&mut bob)
        .await
        .expect("forwarded");
    assert_eq!(
        ServerFrame::decode(&frame),
        Ok(ServerFrame::Forwarded(env(dev(1), dev(2), 1)))
    );
    assert_eq!(host.told(), []);
}

#[tokio::test]
async fn a_forward_to_an_offline_device_is_deposited_and_the_host_told_whose_it_is() {
    let (mailbox, host) = mailbox();
    drop(signed_in(&mailbox, "bob", dev(2)).await);
    let alice = mailbox.open("alice", session_device(1, FIRST_DEVICE));
    let direct = call(&alice, forward(dev(2), 1, Conversation::Direct)).await;
    assert!(
        matches!(direct, Ok(Answer::Forwarded(ForwardOutcome::Stored(_)))),
        "{direct:?}"
    );
    call(&alice, forward(dev(2), 2, Conversation::Group))
        .await
        .expect("deposited");
    assert_eq!(
        host.told(),
        [
            Told::Deposited(dev(2), Cursor(1), Conversation::Direct),
            Told::Deposited(dev(2), Cursor(2), Conversation::Group),
        ]
    );
    let bob = mailbox.open("bob", session_device(2, FIRST_DEVICE));
    let taken = call(
        &bob,
        Op::Take {
            after: Cursor(0),
            max: 10,
        },
    )
    .await;
    assert!(
        matches!(&taken, Ok(Answer::Taken(Batch(items))) if items.len() == 2),
        "{taken:?}"
    );
    assert_eq!(
        call(&bob, Op::Ack { up_to: Cursor(2) }).await,
        Ok(Answer::Acked)
    );
    assert_eq!(host.told().last(), Some(&Told::Acked(dev(2), Cursor(2))));
}

#[tokio::test]
async fn a_device_signing_in_again_keeps_what_is_forwarded_to_it_when_the_older_session_ends() {
    let (mailbox, host) = mailbox();
    let older = signed_in(&mailbox, "bob", dev(2)).await;
    let mut newer = Some(mailbox.open("bob", session_device(2, FIRST_DEVICE)));
    drop(older);
    let alice = mailbox.open("alice", session_device(1, FIRST_DEVICE));
    let outcome = call(&alice, forward(dev(2), 1, Conversation::Direct)).await;
    assert_eq!(outcome, Ok(Answer::Forwarded(ForwardOutcome::Forwarded)));
    assert!(SessionMailbox::next_forwarded(&mut newer).await.is_some());
    assert_eq!(host.told(), []);
}

#[tokio::test]
async fn a_server_without_a_mailbox_or_a_session_over_its_rate_is_refused_typed() {
    let frame = ServerFrame::Request {
        id: 4,
        op: Op::Ack { up_to: Cursor(1) },
    }
    .encode();
    let none = answer(None, &frame, true).await.expect("a server frame");
    let reply = |answer| ServerFrame::Reply {
        id: 4,
        answer: Err(answer),
    };
    assert_eq!(
        ServerFrame::decode(&none[0]),
        Ok(reply(Refusal::Unavailable))
    );
    let (mailbox, _) = mailbox();
    let session = mailbox.open("bob", session_device(2, FIRST_DEVICE));
    let limited = answer(Some(&session), &frame, false)
        .await
        .expect("a server frame");
    assert_eq!(
        ServerFrame::decode(&limited[0]),
        Ok(reply(Refusal::RateLimited))
    );
    assert_eq!(
        answer(Some(&session), br#"{"Request":{}}"#, true).await,
        None
    );
}
