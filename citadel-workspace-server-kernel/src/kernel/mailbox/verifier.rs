//! Which published mailbox keys the server accepts (`KeyVerifier`): a key the device's certified
//! key signed, under the identity its account published, for the device publishing, and not
//! revoked by the account's published list (`PublishedMailboxKey::verify`). It fails closed: an
//! account that published no identity has no key accepted, and a server whose node is not up yet
//! reads none.
//!
//! With each directory it serves the account's published revocation list (`revocations`), so a
//! sender checks the listed devices against the list instead of trusting the server's list.
//!
//! The check (`check`) is pure; the account's published identity is read through the kernel's one
//! source, `push_wake_keys::PublishedIdentities` (the node's account store), which push
//! registration reads too.

use crate::kernel::push_wake_keys::PublishedIdentitiesHandle;
use citadel_multipath::path::{DeviceKey, SignedRevocations};
use citadel_multipath::server::KeyVerifier;
use citadel_multipath::{Cid, DeviceId};
use citadel_user::device_cert_mailbox::PublishedMailboxKey;
use citadel_user::device_roster::PublishedRevocations;
use citadel_user::serialization::SyncIO;

/// Whether `key` is `device`'s, under what its account `published`.
pub fn check(
    published: Option<&PublishedRevocations>,
    device: DeviceId,
    key: &DeviceKey,
) -> Result<(), String> {
    let published = published.ok_or("the account has published no identity")?;
    let key = PublishedMailboxKey::from_bytes(&key.0).map_err(|why| why.to_string())?;
    key.verify(
        &published.identity_key,
        Some(&published.list),
        &device.device,
    )
    .map_err(|why| why.to_string())
}

/// `published`'s list as a server serves it with a directory: the agent's `serve_revocations`
/// encoding (`SyncIO`), which a sender decodes and verifies under the account's identity.
pub fn served(published: &PublishedRevocations) -> Result<SignedRevocations, String> {
    published
        .list
        .serialize_to_vector()
        .map(SignedRevocations)
        .map_err(|why| format!("the revocation list did not encode: {why}"))
}

/// The server's one key check, built once by each composition root.
#[derive(Clone)]
pub struct CertifiedKeys(PublishedIdentitiesHandle);

impl CertifiedKeys {
    pub fn new(identities: PublishedIdentitiesHandle) -> Self {
        Self(identities)
    }
}

impl KeyVerifier for CertifiedKeys {
    async fn verify(&self, device: DeviceId, key: &DeviceKey) -> Result<(), String> {
        let published = self.0.published(device.cid.0).await?;
        check(published.as_ref(), device, key)
    }

    async fn revocations(&self, cid: Cid) -> Option<SignedRevocations> {
        let served = match self.0.published(cid.0).await {
            Ok(published) => published.as_ref().map(served).transpose(),
            Err(why) => Err(why),
        };
        // A list that cannot be read is not served; the sender still checks every key it seals
        // to, so it falls back to the revocations it already holds.
        served.unwrap_or_else(|why| {
            citadel_logging::error!(target: "citadel", "No revocation list served for {cid:?}: {why}");
            None
        })
    }
}
