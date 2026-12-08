//! Accounts that published a device identity, and registrations their devices make.
//!
//! In a server the published identity comes from the node's account store; these tests run the
//! kernel with no node, so `PublishedAccounts` stands in for that store (the kernel's
//! `PublishedIdentities` port) and nothing else is replaced.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use citadel_user::account_signing_key::AccountSigningKey;
use citadel_user::device_cert::{DeviceCertificate, DeviceId, RevocationList};
use citadel_user::device_cert_wake::wake_key_digest;
use citadel_user::device_roster::PublishedRevocations;
use citadel_workspace_server_kernel::kernel::push_wake_keys::PublishedIdentities;
use citadel_workspace_types::WorkspaceProtocolRequest;
use std::collections::BTreeMap;
use std::sync::Mutex;

/// The wake key every test device certifies, unless a test says otherwise.
pub const WAKE_KEY: &[u8] = b"a device's ML-KEM-768 wake public key";

/// One account's identity, as its primary device holds it.
pub struct Identity(AccountSigningKey);

impl Identity {
    pub fn new(seed: u8) -> Self {
        Self(AccountSigningKey::from_seed([seed; 32]))
    }

    /// The list the account publishes at `epoch`, revoking `revoked`.
    pub fn published(&self, epoch: u64, revoked: Vec<DeviceId>) -> PublishedRevocations {
        PublishedRevocations {
            identity_key: self.0.public_key(),
            list: RevocationList::issue(&self.0, epoch, revoked).expect("list"),
        }
    }

    /// `device`'s certificate naming `wake_key`, base64url bincode as the agent hands it out.
    pub fn certificate(&self, device: DeviceId, wake_key: &[u8]) -> String {
        let device_key = AccountSigningKey::from_seed([device[0]; 32]).public_key();
        let cert = DeviceCertificate::issue(
            &self.0,
            device,
            device_key,
            1,
            1,
            Some(wake_key_digest(wake_key)),
        )
        .expect("certificate");
        URL_SAFE_NO_PAD.encode(bincode::serialize(&cert).expect("encodes"))
    }
}

/// The device id as a registration names it.
pub fn device_hex(device: DeviceId) -> String {
    hex::encode(device)
}

/// `device` registering `wake_key` with `certificate` at `endpoint`.
pub fn registration(
    device: DeviceId,
    endpoint: &str,
    wake_key: &[u8],
    certificate: String,
) -> WorkspaceProtocolRequest {
    WorkspaceProtocolRequest::RegisterPushTarget {
        device_id: device_hex(device),
        endpoint: endpoint.to_string(),
        p256dh: "p".to_string(),
        auth: "a".to_string(),
        wake_key: URL_SAFE_NO_PAD.encode(wake_key),
        device_certificate: certificate,
    }
}

/// What accounts published, by username (kept by the account's cid, as the server keys it).
#[derive(Default)]
pub struct PublishedAccounts(Mutex<BTreeMap<u64, PublishedRevocations>>);

impl PublishedAccounts {
    pub fn publish(&self, user: &str, published: PublishedRevocations) {
        let cid = citadel_sdk::types::user::username_to_cid(user);
        let _ = self.0.lock().unwrap().insert(cid, published);
    }
}

#[async_trait::async_trait]
impl PublishedIdentities for PublishedAccounts {
    async fn published(&self, cid: u64) -> Result<Option<PublishedRevocations>, String> {
        Ok(self.0.lock().unwrap().get(&cid).cloned())
    }
}
