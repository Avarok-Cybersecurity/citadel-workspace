//! The push wake key a device's certificate vouches for. Pure: the clock, the fresh device id
//! and the keys come in.
//!
//! The service worker holds the wake key's secret half; the page hands the agent its public
//! half (ML-KEM-768, base64url). The root puts its SHA3-256 in a certificate: a joining
//! device's at pairing (the digest rides in the offer), its own on `CertifyWakeKey`. The
//! workspace server then stores a push registration only for the wake key the certificate
//! names (the SDK's `verify_wake_key`), and drops a revoked device's.
//!
//! On the wire a certificate is bincode, base64url without padding, with no version byte of
//! this agent's: the SDK's type is the format, and the server reads it with the same SDK.

use super::standing::{IdentityStanding, Standing};
use citadel_identity::{base64url_decode, base64url_encode};
use citadel_sdk::prelude::device_cert::{DeviceCertificate, DeviceId, FIRST_DEVICE};
use citadel_sdk::prelude::AccountSigningKey;
use citadel_user::device_cert_wake::wake_key_digest;

#[cfg(test)]
#[path = "wake_tests.rs"]
mod tests;

/// An ML-KEM-768 public key's length: anything else is not a wake key.
pub(crate) const WAKE_KEY_LEN: usize = 1184;

pub(crate) const ONLY_THE_PRIMARY: &str =
    "only the primary device, which holds the account's identity, can certify a wake key";

const NO_CERTIFICATE: &str =
    "this device holds no certificate yet: certify its wake key on the primary first";

/// The wake key's bytes, refused unless it is base64url of an ML-KEM-768 public key.
pub(crate) fn wake_key(text: &str) -> Result<Vec<u8>, String> {
    let bytes = base64url_decode(text).map_err(|_| "the wake key is not base64url".to_string())?;
    if bytes.len() != WAKE_KEY_LEN {
        return Err(format!(
            "the wake key is {} bytes; an ML-KEM-768 public key is {WAKE_KEY_LEN}",
            bytes.len()
        ));
    }
    Ok(bytes)
}

/// The digest an offer carries for `text`, when the page sent a wake key.
pub(crate) fn offered_digest(text: Option<&str>) -> Result<Option<[u8; 32]>, String> {
    text.map(|text| wake_key(text).map(|bytes| wake_key_digest(&bytes)))
        .transpose()
}

/// The root re-issues its own certificate for this device, vouching for `wake_key`. An account
/// with no standing here is its first device, and becomes the root as `FIRST_DEVICE`.
pub(crate) fn certify(
    standing: Option<&Standing>,
    root: &AccountSigningKey,
    wake_key: &[u8],
    now_s: u64,
) -> Result<(Standing, DeviceCertificate), String> {
    let mut identity = match standing {
        None => IdentityStanding::first_device(FIRST_DEVICE),
        Some(Standing::Identity(identity)) => identity.clone(),
        Some(Standing::Certified(_) | Standing::SignInWindow(_)) => {
            return Err(ONLY_THE_PRIMARY.into())
        }
    };
    let certificate = DeviceCertificate::issue(
        root,
        identity.device_id,
        root.public_key(),
        now_s,
        identity.epoch(),
        Some(wake_key_digest(wake_key)),
    )
    .map_err(|err| format!("the certificate was not issued: {err}"))?;
    identity.own_certificate = Some(certificate.clone());
    Ok((Standing::Identity(identity), certificate))
}

/// This device's own certificate, the root issuing its own on first need: what a mailbox key is
/// published under (`multipath::mailbox_key`). A certified device has the one its root made; a
/// root that never certified a wake key issues one for itself now, vouching for no wake key, and
/// returns the standing to keep. Only the root issues, and only for the device it signed in as.
pub(crate) fn own_certificate_or_issue(
    standing: Option<&Standing>,
    root: &AccountSigningKey,
    signed_in_as: DeviceId,
    now_s: u64,
) -> Result<(Option<Standing>, DeviceCertificate), String> {
    let identity = match standing {
        Some(Standing::Certified(device)) => return Ok((None, device.certificate.clone())),
        Some(Standing::Identity(identity)) => identity.clone(),
        Some(Standing::SignInWindow(_)) => return Err(NO_CERTIFICATE.into()),
        None => IdentityStanding::first_device(FIRST_DEVICE),
    };
    if identity.device_id != signed_in_as {
        return Err(ONLY_THE_PRIMARY.into());
    }
    if let Some(own) = &identity.own_certificate {
        return Ok((None, own.clone()));
    }
    let certificate = DeviceCertificate::issue(
        root,
        identity.device_id,
        root.public_key(),
        now_s,
        identity.epoch(),
        None,
    )
    .map_err(|err| format!("the certificate was not issued: {err}"))?;
    let mut issued = identity;
    issued.own_certificate = Some(certificate.clone());
    Ok((Some(Standing::Identity(issued)), certificate))
}

/// This device's own certificate from the root.
pub(crate) fn own_certificate(standing: Option<&Standing>) -> Result<&DeviceCertificate, String> {
    match standing {
        Some(Standing::Certified(device)) => Ok(&device.certificate),
        Some(Standing::Identity(identity)) => identity
            .own_certificate
            .as_ref()
            .ok_or(NO_CERTIFICATE.into()),
        Some(Standing::SignInWindow(_)) | None => Err(NO_CERTIFICATE.into()),
    }
}

/// The root's own certificate, when it vouches for `wake_key` already.
pub(crate) fn certified<'a>(
    standing: Option<&'a Standing>,
    wake_key: &[u8],
) -> Option<&'a DeviceCertificate> {
    let Some(Standing::Identity(identity)) = standing else {
        return None;
    };
    let own = identity.own_certificate.as_ref()?;
    (own.wake_key_digest == Some(wake_key_digest(wake_key))).then_some(own)
}

pub(crate) fn encode_certificate(certificate: &DeviceCertificate) -> Result<String, String> {
    bincode2::serialize(certificate)
        .map(|bytes| base64url_encode(&bytes))
        .map_err(|err| format!("the certificate does not encode: {err}"))
}
