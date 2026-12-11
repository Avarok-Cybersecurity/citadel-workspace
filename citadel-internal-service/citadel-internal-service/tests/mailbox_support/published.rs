//! The test server's key check: every key is taken (delivery is on trial, not whose key it is:
//! the server's key check is citadel-multipath's server_publish and the SDK's
//! PublishedMailboxKey tests), and each account's revocation list is served as the account
//! published it to this server (`DeviceManagementExt::publish_revocations`), so a sender judges
//! the listed devices against it.

use citadel_internal_service::kernel::multipath::serve_revocations;
use citadel_multipath::path::{DeviceKey, SignedRevocations};
use citadel_multipath::server::KeyVerifier;
use citadel_multipath::{Cid, DeviceId};
use citadel_sdk::prelude::*;
use std::sync::{Arc, OnceLock};

/// The server node's accounts, set when the node hands its kernel the remote.
#[derive(Clone, Default)]
pub struct PublishedLists(pub Arc<OnceLock<AccountManager<StackedRatchet, StackedRatchet>>>);

impl KeyVerifier for PublishedLists {
    async fn verify(&self, _: DeviceId, _: &DeviceKey) -> Result<(), String> {
        Ok(())
    }

    async fn revocations(&self, cid: Cid) -> Option<SignedRevocations> {
        let accounts = self.0.get()?;
        let published = accounts
            .published_device_identity(cid.0)
            .await
            .expect("the server reads its own accounts")?;
        Some(serve_revocations(&published.list).expect("a published list encodes"))
    }
}
