//! Which published mailbox keys the server accepts (`KeyVerifier`): a key the device's certified
//! key signed, under the identity its account published, for the device publishing, and not
//! revoked by the account's published list (`PublishedMailboxKey::verify`). It fails closed: an
//! account that published no identity has no key accepted, and neither does a server whose node
//! is not up yet.
//!
//! With each directory it serves the account's published revocation list (`revocations`), so a
//! sender checks the listed devices against the list instead of trusting the server's list.
//!
//! The check (`check`) is pure; the account's published identity is read through
//! `PublishedIdentities`, from the server node's account manager (`NodeIdentities`).

use citadel_multipath::path::{DeviceKey, SignedRevocations};
use citadel_multipath::server::KeyVerifier;
use citadel_multipath::{Cid, DeviceId};
use citadel_sdk::prelude::{NodeRemote, Ratchet};
use citadel_user::device_cert_mailbox::PublishedMailboxKey;
use citadel_user::device_roster::PublishedRevocations;
use citadel_user::serialization::SyncIO;
use parking_lot::RwLock;
use std::sync::Arc;

/// Where the identity key and revocation list each account published are read.
#[async_trait::async_trait]
pub trait PublishedIdentities: Send + Sync {
    /// What account `cid` published; `None` if it published nothing.
    async fn of(&self, cid: u64) -> Result<Option<PublishedRevocations>, String>;
}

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
pub struct CertifiedKeys(Arc<dyn PublishedIdentities>);

impl CertifiedKeys {
    pub fn new(identities: Arc<dyn PublishedIdentities>) -> Self {
        Self(identities)
    }
}

impl KeyVerifier for CertifiedKeys {
    async fn verify(&self, device: DeviceId, key: &DeviceKey) -> Result<(), String> {
        let published = self.0.of(device.cid.0).await?;
        check(published.as_ref(), device, key)
    }

    async fn revocations(&self, cid: Cid) -> Option<SignedRevocations> {
        let served = match self.0.of(cid.0).await {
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

/// A server node's published identities, from its account manager once the node is up.
pub struct NodeIdentities<R: Ratchet>(pub Arc<RwLock<Option<NodeRemote<R>>>>);

#[async_trait::async_trait]
impl<R: Ratchet> PublishedIdentities for NodeIdentities<R> {
    async fn of(&self, cid: u64) -> Result<Option<PublishedRevocations>, String> {
        let manager = self.0.read().as_ref().map(|r| r.account_manager().clone());
        let manager = manager.ok_or("the server node is not up")?;
        manager
            .published_device_identity(cid)
            .await
            .map_err(|why| why.to_string())
    }
}
