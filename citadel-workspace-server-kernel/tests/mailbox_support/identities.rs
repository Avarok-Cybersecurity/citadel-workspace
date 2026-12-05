//! Accounts' published identities, and mailbox keys their devices publish under them: what the
//! server's key check (`kernel::mailbox::verifier`) reads. Keys are derived from fixed seeds, so a
//! test names a device and gets the same certified key every time.

use async_trait::async_trait;
use citadel_multipath::path::DeviceKey;
use citadel_multipath::DeviceId;
use citadel_user::account_signing_key::AccountSigningKey;
use citadel_user::device_cert::{DeviceCertificate, RevocationList};
use citadel_user::device_cert_mailbox::PublishedMailboxKey;
use citadel_user::device_roster::PublishedRevocations;
use citadel_workspace_server_kernel::kernel::mailbox::verifier::CertifiedKeys;
use citadel_workspace_server_kernel::kernel::push_wake_keys::PublishedIdentities;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// Account `cid`'s identity key.
pub fn identity(cid: u64) -> AccountSigningKey {
    AccountSigningKey::from_seed([cid as u8; 32])
}

fn device_key(dev: DeviceId) -> AccountSigningKey {
    let mut seed = [0u8; 32];
    seed[..16].copy_from_slice(&dev.device);
    seed[16] = dev.cid.0 as u8;
    seed[17] = 1;
    AccountSigningKey::from_seed(seed)
}

/// `dev`'s mailbox key, signed by its device key, which `by` certified.
pub fn signed_under(by: &AccountSigningKey, dev: DeviceId) -> DeviceKey {
    let device = device_key(dev);
    let cert = DeviceCertificate::issue(by, dev.device, device.public_key(), 1, 0, None);
    let mailbox_key = dev.cid.0.to_le_bytes().to_vec();
    let published =
        PublishedMailboxKey::sign(&device, &by.public_key(), cert.unwrap(), mailbox_key);
    DeviceKey(published.to_bytes().unwrap())
}

/// `dev`'s mailbox key, certified by its own account's identity.
pub fn certified(dev: DeviceId) -> DeviceKey {
    signed_under(&identity(dev.cid.0), dev)
}

/// What each account published, set by the test.
#[derive(Default)]
pub struct Published(Mutex<HashMap<u64, PublishedRevocations>>);

impl Published {
    /// Account `cid` publishes its identity, revoking `revoked` at `epoch`.
    pub fn publish(&self, cid: u64, epoch: u64, revoked: Vec<[u8; 16]>) {
        let id = identity(cid);
        let list = RevocationList::issue(&id, epoch, revoked).unwrap();
        let published = PublishedRevocations {
            identity_key: id.public_key(),
            list,
        };
        self.0.lock().unwrap().insert(cid, published);
    }
}

#[async_trait]
impl PublishedIdentities for Published {
    async fn published(&self, cid: u64) -> Result<Option<PublishedRevocations>, String> {
        Ok(self.0.lock().unwrap().get(&cid).cloned())
    }
}

/// The server's key check over what `published` holds.
pub fn keys(published: &Arc<Published>) -> CertifiedKeys {
    CertifiedKeys::new(published.clone())
}

/// A key check under which each of `cids` has published its identity, revoking nothing.
pub fn published_for(cids: &[u64]) -> CertifiedKeys {
    let published = Arc::new(Published::default());
    for cid in cids {
        published.publish(*cid, 1, Vec::new());
    }
    keys(&published)
}
