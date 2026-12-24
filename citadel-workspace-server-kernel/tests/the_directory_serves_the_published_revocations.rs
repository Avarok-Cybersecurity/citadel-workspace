//! With an account's devices, the server serves the revocation list the account's identity
//! signed and published (`CertifiedKeys::revocations`), so a sender judges the listed devices
//! against it instead of trusting the listing. This is the parent's half of that contract: the
//! list is there, decodes, verifies under the account's identity and revokes the device it names.
//! The sender's half (a revoked device the server still lists gets no copy) is proven end to end
//! by the agent's `an_agent_messenger_reaches_every_device`.
//!
//! Control: make `CertifiedKeys::revocations` return `None` → this test fails.

mod mailbox_support;

use citadel_multipath::path::DeviceKey;
use citadel_multipath::server::{Answer, MailboxLimits, Op, Refusal, ServerFrame};
use citadel_multipath::Cid;
use citadel_user::device_cert::RevocationList;
use citadel_user::serialization::SyncIO;
use citadel_workspace_server_kernel::kernel::mailbox::{
    answer, session_device, KernelMailbox, SessionMailbox,
};
use mailbox_support::identities::{certified, identity, keys, Published};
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
const BOB: u64 = 2;
const PHONE: [u8; 16] = [7; 16];

async fn call(session: &SessionMailbox, op: Op) -> Result<Answer, Refusal> {
    let frame = ServerFrame::Request { id: 1, op }.encode();
    let reply = answer(Some(session), &frame, true).await.expect("a reply");
    match ServerFrame::decode(&reply[0]).expect("a server frame") {
        ServerFrame::Reply { answer, .. } => answer,
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn alices_devices_come_with_the_list_that_revokes_her_phone() {
    let published = Arc::new(Published::default());
    published.publish(ALICE, 1, Vec::new());
    published.publish(BOB, 1, Vec::new());
    let mailbox = KernelMailbox::new(
        Arc::new(Recording::new(QUOTA)),
        LIMITS,
        keys(&published),
        server_identity(),
    );
    let phone = mailbox.open("alice", session_device(ALICE, PHONE));
    let key: DeviceKey = certified(session_device(ALICE, PHONE));
    assert_eq!(
        call(&phone, Op::Publish { key }).await,
        Ok(Answer::Published)
    );

    // Alice revokes the phone. Its listing is still here (no DevicesRevoked reached this
    // mailbox), which is exactly the listing a sender must not trust alone.
    published.publish(ALICE, 2, vec![PHONE]);
    let bob = mailbox.open("bob", session_device(BOB, [1; 16]));
    let listing = call(&bob, Op::Devices { cid: Cid(ALICE) }).await;
    let Ok(Answer::Devices(_, Some(served))) = listing else {
        panic!("no revocation list served with Alice's devices: {listing:?}");
    };
    let list = RevocationList::deserialize_from_vector(&served.0).expect("a revocation list");
    list.verify(&identity(ALICE).public_key())
        .expect("signed by Alice's identity");
    assert_eq!((list.epoch, list.revoked), (2, vec![PHONE]));
}
