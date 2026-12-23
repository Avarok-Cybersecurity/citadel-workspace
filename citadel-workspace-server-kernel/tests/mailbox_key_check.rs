//! The server accepts a published mailbox key only when its account stands behind it
//! (`kernel::mailbox::verifier`): the device's certified key signed it, under the identity the
//! account published, and the account's list does not revoke the device. Anything else is
//! refused as `KeyNotVouched`, and so is every key of an account that published no identity.
//!
//! Control: make `CertifiedKeys::verify` return `Ok(())` → every refusal case here fails.

mod mailbox_support;

use citadel_multipath::path::DeviceKey;
use citadel_multipath::server::{Answer, MailboxLimits, Op, Refusal, ServerFrame};
use citadel_multipath::DeviceId;
use citadel_workspace_server_kernel::kernel::mailbox::{answer, session_device, KernelMailbox};
use mailbox_support::identities::{certified, identity, keys, signed_under, Published};
use mailbox_support::{server_identity, Recording, QUOTA};
use std::sync::Arc;

/// Test values; a certified key is about 9 KB.
const LIMITS: MailboxLimits = MailboxLimits {
    max_ttl_ms: 60_000,
    max_key_bytes: 16_384,
    max_take: 16,
    quota: QUOTA,
};
const ALICE: u64 = 1;
const PHONE: [u8; 16] = [7; 16];

fn phone() -> DeviceId {
    session_device(ALICE, PHONE)
}

/// What the server answers `phone()` publishing `key`, after `publish` set what was published.
async fn publishing(key: DeviceKey, publish: impl FnOnce(&Published)) -> Result<Answer, Refusal> {
    let published = Arc::new(Published::default());
    publish(&published);
    let mailbox = KernelMailbox::new(
        Arc::new(Recording::new(QUOTA)),
        LIMITS,
        keys(&published),
        server_identity(),
    );
    let session = mailbox.open("alice", phone());
    let frame = ServerFrame::Request {
        id: 1,
        op: Op::Publish { key },
    }
    .encode();
    let reply = answer(Some(&session), &frame, true).await.expect("a reply");
    match ServerFrame::decode(&reply[0]).expect("a server frame") {
        ServerFrame::Reply { answer, .. } => answer,
        other => panic!("{other:?}"),
    }
}

fn refused(outcome: Result<Answer, Refusal>, what: &str) {
    assert!(
        matches!(outcome, Err(Refusal::KeyNotVouched(_))),
        "{what}: {outcome:?}"
    );
}

#[tokio::test]
async fn a_key_its_account_certified_is_accepted() {
    let outcome = publishing(certified(phone()), |p| p.publish(ALICE, 1, Vec::new())).await;
    assert_eq!(outcome, Ok(Answer::Published));
}

#[tokio::test]
async fn a_key_that_is_not_a_certified_one_is_refused() {
    let bare = DeviceKey(b"just a key".to_vec());
    refused(
        publishing(bare, |p| p.publish(ALICE, 1, Vec::new())).await,
        "bare key",
    );
}

#[tokio::test]
async fn a_key_certified_under_another_identity_is_refused() {
    let other = signed_under(&identity(99), phone());
    refused(
        publishing(other, |p| p.publish(ALICE, 1, Vec::new())).await,
        "another identity",
    );
}

#[tokio::test]
async fn a_revoked_device_has_its_key_refused() {
    let outcome = publishing(certified(phone()), |p| p.publish(ALICE, 2, vec![PHONE])).await;
    refused(outcome, "revoked device");
}

#[tokio::test]
async fn an_account_that_published_no_identity_has_no_key_accepted() {
    refused(publishing(certified(phone()), |_| {}).await, "no identity");
}
