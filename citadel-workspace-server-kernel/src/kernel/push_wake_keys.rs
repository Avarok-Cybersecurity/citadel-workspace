//! Whether a push registration's wake key is one the account's identity vouches for, and
//! forgetting the push targets of devices the account revoked.
//!
//! A wake is sealed to the device's ML-KEM-768 wake key, so whoever names that key decides who
//! can read the account's wakes. The kernel stores a registration only when the device's
//! certificate, made by the identity key the account published to this server, names the wake
//! key, is for the registering device, and is not revoked by the account's published list. An
//! account that has published no identity is refused: there is nothing to check the key against.

use crate::kernel::push_targets::{PushSubscriptionIn, PushTargetHostHandle};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use bincode::Options;
use citadel_user::device_cert::{DeviceCertificate, DeviceId};
use citadel_user::device_cert_wake::verify_wake_key;
use citadel_user::device_roster::PublishedRevocations;
use std::sync::Arc;

/// Said when the account has published no device identity to this server.
pub(crate) const NO_IDENTITY: &str =
    "push notifications need this account's devices to be set up on this server first";

/// A certificate is a 1952-byte key, a 3309-byte signature and a few fields; anything much
/// larger is not one, and is refused before it is decoded.
const CERTIFICATE_LIMIT: u64 = 8 * 1024;

/// Where an account's published identity key and revocation list are read: the node's account
/// store in a server, which a test replaces with its own. Push registration and the mailbox's key
/// check (`mailbox::verifier`) both read it.
#[async_trait::async_trait]
pub trait PublishedIdentities: Send + Sync {
    /// What account `cid` published; `None` if it published nothing.
    async fn published(&self, cid: u64) -> Result<Option<PublishedRevocations>, String>;
}

pub type PublishedIdentitiesHandle = Arc<dyn PublishedIdentities>;

fn refused(why: impl std::fmt::Display) -> String {
    format!("push notifications were refused: {why}")
}

/// A device id as the agent names it: 32 lowercase hex characters.
pub fn device_id_from_hex(text: &str) -> Option<DeviceId> {
    let lowercase_hex = text.len() == 32
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if !lowercase_hex {
        return None;
    }
    hex::decode(text).ok()?.try_into().ok()
}

fn certificate(text: &str) -> Result<DeviceCertificate, String> {
    let bytes = URL_SAFE_NO_PAD
        .decode(text)
        .map_err(|_| refused("the device certificate is not base64url"))?;
    bincode::DefaultOptions::new()
        .with_fixint_encoding()
        .with_limit(CERTIFICATE_LIMIT)
        .deserialize(&bytes)
        .map_err(|_| refused("the device certificate is not one"))
}

/// Whether `sub`'s wake key is vouched for by `published`, the account's identity and list.
pub fn wake_key_vouched(
    sub: &PushSubscriptionIn,
    published: Option<&PublishedRevocations>,
) -> Result<(), String> {
    let published = published.ok_or_else(|| NO_IDENTITY.to_string())?;
    let device_id = device_id_from_hex(&sub.device_id)
        .ok_or_else(|| refused("the device id is not the device certificate's"))?;
    let cert = certificate(&sub.device_certificate)?;
    let wake_key = URL_SAFE_NO_PAD
        .decode(&sub.wake_key)
        .map_err(|_| refused("the wake key is not base64url"))?;
    verify_wake_key(
        &cert,
        &published.identity_key,
        Some(&published.list),
        &device_id,
        &wake_key,
    )
    .map_err(refused)
}

/// Unregisters each revoked device's push target for `user_id`. Every device is tried; the
/// devices whose target could not be removed are returned with the host's reason.
pub async fn forget_revoked(
    host: &PushTargetHostHandle,
    user_id: &str,
    devices: &[DeviceId],
) -> Vec<(String, String)> {
    let Some(host) = host else {
        return Vec::new();
    };
    let mut failed = Vec::new();
    for device in devices {
        let device_id = hex::encode(device);
        if let Err(why) = host.unregister(user_id, &device_id).await {
            failed.push((device_id, why.0));
        }
    }
    failed
}
