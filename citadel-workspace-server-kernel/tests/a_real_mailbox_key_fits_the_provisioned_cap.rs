//! The `[mailbox]` limits a server is actually given (the docker `kernel.toml`, and the lines a
//! tenant's `provisioning.mjs` writes) accept the largest mailbox key a real device publishes: an
//! ML-KEM-768 public key, certified as a `PublishedMailboxKey`. Both sources are read at test time,
//! so this test cannot drift from them.
//!
//! Control: set `max_key_bytes = 8192` in either source → its test fails.

mod mailbox_support;

use citadel_multipath::path::DeviceKey;
use citadel_multipath::server::{Answer, MailboxLimits, Op, ServerFrame};
use citadel_user::device_cert::DeviceCertificate;
use citadel_user::device_cert_mailbox::PublishedMailboxKey;
use citadel_workspace_server_kernel::kernel::mailbox::config::{resolve, MailboxConfig};
use citadel_workspace_server_kernel::kernel::mailbox::{answer, session_device, KernelMailbox};
use common::production_server::shipped_mailbox_toml;
use mailbox_support::identities::{identity, keys, Published};
use mailbox_support::{server_identity, Recording};
use std::sync::Arc;

const ALICE: u64 = 1;
const PHONE: [u8; 16] = [7; 16];

fn source(path: &str) -> String {
    let path = format!("{}/../{path}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&path).unwrap_or_else(|why| panic!("{path}: {why}"))
}

fn limits_of(table: &str) -> MailboxLimits {
    let config: MailboxConfig = toml::from_str(table).expect("a [mailbox] table");
    resolve(Some(&config)).expect("limits a server starts with")
}

/// The `[mailbox]` table of the docker kernel.toml.
fn docker_limits() -> MailboxLimits {
    let file: toml::Table = toml::from_str(&shipped_mailbox_toml()).unwrap();
    limits_of(&toml::to_string(&file["mailbox"]).unwrap())
}

/// The `[mailbox]` lines `provisioning.mjs` writes: its string literals after `"[mailbox]",`, up to
/// the call's close.
fn provisioned_limits() -> MailboxLimits {
    let js = source("deploy/tenant-worker/control/provisioning.mjs");
    let start = js
        .find("\"[mailbox]\",")
        .expect("provisioning writes [mailbox]");
    let block = &js[start + "\"[mailbox]\",".len()..];
    let block = &block[..block.find(");").expect("the close of the push")];
    let table: Vec<&str> = block
        .lines()
        .map(str::trim)
        .filter(|line| line.starts_with('"'))
        .map(|line| line.trim_end_matches(',').trim_matches('"'))
        .collect();
    limits_of(&table.join("\n"))
}

/// The phone's ML-KEM-768 public key, certified by Alice's identity and signed by its device key.
fn real_key() -> DeviceKey {
    let (public, _secret) = citadel_kem_seal::keypair([9; citadel_kem_seal::KEYGEN_RANDOM_LEN]);
    let device = citadel_user::account_signing_key::AccountSigningKey::from_seed([3; 32]);
    let by = identity(ALICE);
    let cert = DeviceCertificate::issue(&by, PHONE, device.public_key(), 1, 0, None).unwrap();
    let published = PublishedMailboxKey::sign(&device, &by.public_key(), cert, public);
    DeviceKey(published.to_bytes().unwrap())
}

async fn publishes_under(limits: MailboxLimits) {
    let key = real_key();
    assert!(
        key.0.len() as u64 <= limits.max_key_bytes,
        "a real key is {} bytes; the cap is {}",
        key.0.len(),
        limits.max_key_bytes
    );
    let published = Arc::new(Published::default());
    published.publish(ALICE, 1, Vec::new());
    let mailbox = KernelMailbox::new(
        Arc::new(Recording::new(limits.quota)),
        limits,
        keys(&published),
        server_identity(),
    );
    let session = mailbox.open("alice", session_device(ALICE, PHONE));
    let frame = ServerFrame::Request {
        id: 1,
        op: Op::Publish { key },
    }
    .encode();
    let reply = answer(Some(&session), &frame, true).await.expect("a reply");
    match ServerFrame::decode(&reply[0]).expect("a server frame") {
        ServerFrame::Reply { answer, .. } => assert_eq!(answer, Ok(Answer::Published)),
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn the_docker_kernel_accepts_a_real_mailbox_key() {
    publishes_under(docker_limits()).await;
}

#[tokio::test]
async fn a_provisioned_tenant_accepts_a_real_mailbox_key() {
    publishes_under(provisioned_limits()).await;
}
