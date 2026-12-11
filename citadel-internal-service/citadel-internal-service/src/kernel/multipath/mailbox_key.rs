//! The key this device publishes to its server's mailbox directory, signed as the SDK's
//! `PublishedMailboxKey`: by the account record's own signing key, under the certificate the
//! account's identity made for this device. Pure: the standing and the keys come in.
//!
//! A root signs with the identity key itself, under its own certificate, which it issues on first
//! need (`own_certificate_or_issue`); a certified device signs with its device key under its
//! root's. Either way the server and every sender check it with `PublishedMailboxKey::verify`,
//! and a device that is neither publishes nothing.

use crate::kernel::p2p_kex::standing::Standing;
use crate::kernel::p2p_kex::wake::own_certificate_or_issue;
use citadel_multipath::path::DeviceKey;
use citadel_sdk::prelude::device_cert::DeviceId;
use citadel_sdk::prelude::AccountSigningKey;
use citadel_user::device_cert_mailbox::PublishedMailboxKey;

/// `mailbox_key`, signed by `signing_key` as `signed_in_as` (module docs), and the standing to
/// keep when a root issued its own certificate for it.
pub(crate) fn published_mailbox_key(
    standing: Option<&Standing>,
    signing_key: &AccountSigningKey,
    signed_in_as: DeviceId,
    now_s: u64,
    mailbox_key: Vec<u8>,
) -> Result<(Option<Standing>, DeviceKey), String> {
    let (kept, certificate) = own_certificate_or_issue(standing, signing_key, signed_in_as, now_s)?;
    let identity_key = match standing {
        Some(Standing::Certified(device)) => device.identity_key.clone(),
        _ => signing_key.public_key(),
    };
    PublishedMailboxKey::sign(signing_key, &identity_key, certificate, mailbox_key)
        .to_bytes()
        .map(|bytes| (kept, DeviceKey(bytes)))
        .map_err(|err| format!("the mailbox key does not encode: {err}"))
}

#[cfg(test)]
#[path = "mailbox_key_tests.rs"]
mod tests;
