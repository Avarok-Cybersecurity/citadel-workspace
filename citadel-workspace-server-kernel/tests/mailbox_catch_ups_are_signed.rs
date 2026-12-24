//! What wakes a device something was deposited for (`kernel::mailbox::catch_up`): a
//! `MailboxCatchUp` signed with the server's wake key, for that device alone, carrying the cursor
//! and expiring with the deposit. The host is handed nothing unsigned.

mod mailbox_support;

use citadel_multipath::server::{Answer, Conversation, MailboxLimits, Op, Refusal, ServerFrame};
use citadel_multipath::{Cursor, DeviceId};
use citadel_sdk::prelude::device_cert::FIRST_DEVICE;
use citadel_workspace_server_kernel::kernel::mailbox::{
    answer, device_hex, session_device, KernelMailbox, SessionMailbox,
};
use citadel_workspace_server_kernel::kernel::wake_notices::notice::{
    Notice, NoticeBody, NoticeRefused,
};
use mailbox_support::{dev, env, key, server_identity, Recording, QUOTA};
use std::sync::Arc;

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

async fn forward_to(mailbox: &KernelMailbox, to: DeviceId, n: u8) {
    let alice = mailbox.open("alice", session_device(1, FIRST_DEVICE));
    let op = Op::Forward {
        to,
        env: env(dev(1), to, n),
        conversation: Conversation::Direct,
    };
    call(&alice, op).await.expect("deposited");
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}

#[tokio::test]
async fn a_deposit_wakes_its_device_with_a_catch_up_signed_for_it_alone() {
    let (mailbox, host) = mailbox();
    let bob = mailbox.open("bob", dev(2));
    assert_eq!(
        call(&bob, Op::Publish { key: key(dev(2)) }).await,
        Ok(Answer::Published)
    );
    drop(bob);
    forward_to(&mailbox, dev(2), 1).await;
    forward_to(&mailbox, dev(2), 2).await;

    let catch_ups = host.catch_ups.lock().unwrap().clone();
    assert_eq!(catch_ups.len(), 2);
    let vk = server_identity().wake_key().verifying_key();
    let device = device_hex(dev(2));
    for (n, c) in catch_ups.iter().enumerate() {
        let notice =
            Notice::open(&c.notice, &vk, &device, now_ms()).expect("signed for bob's device");
        assert_eq!(
            notice.body,
            NoticeBody::MailboxCatchUp {
                up_to: n as u64 + 1
            }
        );
        assert_eq!(
            (notice.account.as_str(), notice.server.as_str()),
            ("bob", "acme.example")
        );
        assert_eq!((c.user_id.as_str(), c.up_to), ("bob", Cursor(n as u64 + 1)));
        assert_eq!(notice.expires_at_ms, c.expires_at.0);
        assert!(
            notice.expires_at_ms > now_ms(),
            "live while the deposit waits"
        );
    }
    let other = device_hex(DeviceId {
        device: [9; 16],
        ..dev(2)
    });
    let refused = Notice::open(&catch_ups[0].notice, &vk, &other, now_ms());
    assert_eq!(refused, Err(NoticeRefused::OtherDevice));
    let forger = citadel_workspace_server_kernel::kernel::wake_notices::signer::WakeSigningKey::from_identity_seed(&[8; 32]);
    let refused = Notice::open(
        &catch_ups[0].notice,
        &forger.verifying_key(),
        &device,
        now_ms(),
    );
    assert_eq!(refused, Err(NoticeRefused::BadSignature));
}
