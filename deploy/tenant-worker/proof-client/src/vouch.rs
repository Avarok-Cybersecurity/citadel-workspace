//! A mailbox key the server accepts. Its key check fails closed (`kernel::mailbox::verifier`): a
//! key counts only when the device's certified key signed it, under the identity the account
//! published. So a proof account publishes an identity, as the agent does, and certifies the
//! device its session signed in as before it publishes a mailbox key.

use citadel_sdk::devices::DeviceManagementExt;
use citadel_sdk::prelude::*;
use citadel_user::account_signing_key::AccountSigningKey;
use citadel_user::device_cert::{DeviceCertificate, RevocationList};
use citadel_user::device_cert_mailbox::PublishedMailboxKey;

/// The epoch of the account's first revocation list; certificates issued under it carry epoch 0.
const FIRST_LIST_EPOCH: u64 = 1;
const CERTIFICATE_EPOCH: u64 = 0;
const ISSUED_AT_S: u64 = 1;

fn refused(what: &str, why: impl std::fmt::Debug) -> NetworkError {
    NetworkError::msg(format!("{what}: {why:?}"))
}

/// Publishes a new identity for `conn`'s account, and returns `mailbox_key` signed by a key for
/// the device the session signed in as, which that identity certified.
pub(crate) async fn publish_identity_and_vouch<R: Ratchet>(
    conn: &CitadelClientServerConnection<R>,
    mailbox_key: Vec<u8>,
) -> Result<Vec<u8>, NetworkError> {
    let identity = AccountSigningKey::generate();
    let list = RevocationList::issue(&identity, FIRST_LIST_EPOCH, Vec::new())
        .map_err(|e| refused("the revocation list", e))?;
    conn.publish_revocations(identity.public_key(), list)
        .await?;
    let device = AccountSigningKey::generate();
    let certificate = DeviceCertificate::issue(
        &identity,
        conn.device,
        device.public_key(),
        ISSUED_AT_S,
        CERTIFICATE_EPOCH,
        None,
    )
    .map_err(|e| refused("the device certificate", e))?;
    PublishedMailboxKey::sign(&device, &identity.public_key(), certificate, mailbox_key)
        .to_bytes()
        .map_err(|e| refused("the mailbox key", e))
}
