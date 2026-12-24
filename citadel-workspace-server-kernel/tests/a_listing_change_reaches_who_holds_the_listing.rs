//! When an account's device listing changes, the server tells every live session that fetched
//! that listing, and no other: a device revoked (`KernelMailbox::revoke`, what
//! `NodeResult::DevicesRevoked` calls), wherever the revocation was made, or a device that
//! publishes its key at sign-in. The notice names only the account; each agent reads the listing
//! again and judges it under the account's pinned identity.

mod mailbox_support;

use citadel_multipath::server::{Answer, ListingChanged, MailboxLimits, Op, Refusal, ServerFrame};
use citadel_multipath::Cid;
use citadel_sdk::prelude::device_cert::FIRST_DEVICE;
use citadel_workspace_server_kernel::kernel::mailbox::{
    answer, session_device, KernelMailbox, SessionMailbox,
};
use mailbox_support::{key, server_identity, Recording, QUOTA};
use std::sync::Arc;
use std::time::Duration;

/// Test values; a certified key is about 9 KB.
const LIMITS: MailboxLimits = MailboxLimits {
    max_ttl_ms: 60_000,
    max_key_bytes: 16_384,
    max_take: 16,
    quota: QUOTA,
};
const ALICE: u64 = 1;
const BOB: u64 = 2;
const CAROL: u64 = 3;
const PHONE: [u8; 16] = [7; 16];

fn mailbox() -> KernelMailbox {
    let keys = mailbox_support::identities::published_for(&[ALICE, BOB]);
    KernelMailbox::new(
        Arc::new(Recording::new(QUOTA)),
        LIMITS,
        keys,
        server_identity(),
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

/// A session of `cid`'s first device that fetched `of`'s listing.
async fn holding(mailbox: &KernelMailbox, cid: u64, of: u64) -> Option<SessionMailbox> {
    let session = mailbox.open(&cid.to_string(), session_device(cid, FIRST_DEVICE));
    let listed = call(&session, Op::Devices { cid: Cid(of) }).await;
    assert!(matches!(listed, Ok(Answer::Devices(..))), "{listed:?}");
    Some(session)
}

/// The next listing notice the session is sent, if one comes soon.
async fn told(session: &mut Option<SessionMailbox>) -> Option<ListingChanged> {
    let next = SessionMailbox::next_forwarded(session);
    let frame = tokio::time::timeout(Duration::from_millis(200), next).await;
    let frame = frame.ok()?.expect("the queue is open");
    Some(ListingChanged::decode(&frame)?.expect("a readable notice"))
}

fn changed(cid: u64) -> Option<ListingChanged> {
    Some(ListingChanged { cid: Cid(cid) })
}

/// Control: drop the `tell_watchers` call in `KernelMailbox::revoke` → no one is told.
#[tokio::test]
async fn a_revocation_reaches_the_contact_and_the_accounts_other_device_only() {
    let mailbox = mailbox();
    let mut alice = holding(&mailbox, ALICE, BOB).await;
    let mut bobs_laptop = holding(&mailbox, BOB, BOB).await;
    let mut carol = Some(mailbox.open("carol", session_device(CAROL, FIRST_DEVICE)));

    mailbox.revoke(BOB, &[PHONE]).await.expect("revoked");
    assert_eq!(told(&mut alice).await, changed(BOB), "the contact");
    assert_eq!(
        told(&mut bobs_laptop).await,
        changed(BOB),
        "Bob's own device"
    );
    assert_eq!(
        told(&mut carol).await,
        None,
        "Carol never fetched Bob's listing"
    );
}

/// The device signs in again while its older session lingers; the new one fetched nothing yet,
/// and fetches every listing as it starts. Control: carry the replaced session's `watching` over
/// in sessions.rs `SessionMailbox::open` → the new session is told.
#[tokio::test]
async fn a_session_is_told_only_of_what_it_fetched_itself() {
    let mailbox = mailbox();
    let _older = holding(&mailbox, ALICE, BOB).await;
    let mut again = Some(mailbox.open("alice", session_device(ALICE, FIRST_DEVICE)));
    mailbox.revoke(BOB, &[PHONE]).await.expect("revoked");
    assert_eq!(told(&mut again).await, None);
}

/// Control: drop the `tell_watchers` call from `Op::Publish` in citadel-multipath's
/// `Service::answer` → Alice is not told.
#[tokio::test]
async fn a_device_signing_in_reaches_who_holds_its_accounts_listing() {
    let mailbox = mailbox();
    let mut alice = holding(&mailbox, ALICE, BOB).await;
    let phone = mailbox.open("bob", session_device(BOB, PHONE));
    let key = key(session_device(BOB, PHONE));
    assert_eq!(
        call(&phone, Op::Publish { key }).await,
        Ok(Answer::Published)
    );
    assert_eq!(told(&mut alice).await, changed(BOB));
}
