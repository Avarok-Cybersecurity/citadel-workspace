//! This device's real `DeviceCrypto`: each envelope sealed to the recipient device's published
//! ML-KEM-768 mailbox key (citadel-kem-seal, binding the envelope header) and signed inside the
//! seal by this device's ML-DSA-65 key, with the certificate its account's identity made for it.
//!
//! Sealing checks the recipient's published key under that account's identity first, so a key
//! the server substituted is never sealed to. Opening checks the sender: its certificate under
//! the sender account's identity, for the device the header names, not revoked, and its
//! signature over the header and the plaintext. Pure: keys, identities and randomness come in.

use super::admission;
use citadel_kem_seal::{Scheme, SEAL_RANDOM_LEN};
use citadel_multipath::path::{DeviceKey, Listing, SealedNotice};
use citadel_multipath::state::{Admission, CryptoError, DeviceCrypto, Unverified};
use citadel_multipath::wire::{Header, SealedEnvelope};
use citadel_multipath::{Cid, DeviceId};
use citadel_sdk::prelude::device_cert::{
    verify_device_signature, DeviceCertificate, RevocationList,
};
use citadel_sdk::prelude::AccountSigningKey;
use citadel_user::device_cert_mailbox::PublishedMailboxKey;
use citadel_user::serialization::SyncIO;
use serde::{Deserialize, Serialize};

pub(crate) const MAILBOX_ITEM: Scheme = Scheme {
    domain: b"citadel-mailbox-item-v1",
    header: [0xC6, 0x01],
};
pub(crate) const MAILBOX_NOTICE: Scheme = Scheme {
    domain: b"citadel-mailbox-notice-v1",
    header: [0xC7, 0x01],
};
/// The domain the sender's signature is made under, inside the seal.
const ITEM_SIGNATURE_DOMAIN: &[u8] = b"citadel-mailbox-item-signature-v1";

/// The identity key each account pinned here, and its newest verified revocation list.
pub(crate) trait KnownIdentities {
    fn identity(&self, cid: Cid) -> Option<(Vec<u8>, Option<RevocationList>)>;
    /// `list`, verified under `cid`'s identity and newer than the one held, becomes the newest:
    /// a server can no longer hide it by serving an older one.
    fn observe(&mut self, cid: Cid, list: &RevocationList);
}

/// 32 fresh random bytes per seal, from the OS in production.
pub(crate) trait SealRandomness {
    fn seal_random(&mut self) -> [u8; SEAL_RANDOM_LEN];
}

/// What a seal carries: the plaintext, signed.
#[derive(Serialize, Deserialize)]
struct SignedItem {
    certificate: DeviceCertificate,
    signature: Vec<u8>,
    plain: Vec<u8>,
}

fn signed_body(bound: &[u8], plain: &[u8]) -> Vec<u8> {
    let mut body = Vec::with_capacity(ITEM_SIGNATURE_DOMAIN.len() + 1 + bound.len() + plain.len());
    body.extend_from_slice(ITEM_SIGNATURE_DOMAIN);
    body.push(0);
    body.extend_from_slice(&(bound.len() as u32).to_be_bytes());
    body.extend_from_slice(bound);
    body.extend_from_slice(plain);
    body
}

pub(crate) struct SealedDeviceCrypto<I, R> {
    pub(crate) device: DeviceId,
    pub(crate) mailbox_secret: Vec<u8>,
    pub(crate) signing_key: AccountSigningKey,
    pub(crate) certificate: DeviceCertificate,
    pub(crate) identities: I,
    pub(crate) randomness: R,
}

impl<I: KnownIdentities, R: SealRandomness> SealedDeviceCrypto<I, R> {
    /// The mailbox key `to` publishes, checked under its account's identity.
    fn recipient_key(&self, to: DeviceId, key: &DeviceKey) -> Result<Vec<u8>, CryptoError> {
        let (identity, list) = self
            .identities
            .identity(to.cid)
            .ok_or(CryptoError::Rejected)?;
        let published =
            PublishedMailboxKey::from_bytes(&key.0).map_err(|_| CryptoError::Malformed)?;
        published
            .verify(&identity, list.as_ref(), &to.device)
            .map_err(|_| CryptoError::Rejected)?;
        Ok(published.mailbox_key)
    }

    /// Whether `item` is signed by the device `from` names, under its account's identity.
    fn check_sender(
        &self,
        from: DeviceId,
        bound: &[u8],
        item: &SignedItem,
    ) -> Result<(), CryptoError> {
        let (identity, list) = self
            .identities
            .identity(from.cid)
            .ok_or(CryptoError::Rejected)?;
        let cert = &item.certificate;
        let revoked = list
            .as_ref()
            .is_some_and(|list| list.verify(&identity).is_err() || list.revokes(&from.device));
        if revoked || cert.device_id != from.device || cert.verify(&identity).is_err() {
            return Err(CryptoError::Rejected);
        }
        verify_device_signature(
            &cert.device_key,
            signed_body(bound, &item.plain),
            &item.signature,
        )
        .map_err(|_| CryptoError::Rejected)
    }
}

impl<I: KnownIdentities, R: SealRandomness> DeviceCrypto for SealedDeviceCrypto<I, R> {
    fn device(&self) -> DeviceId {
        self.device
    }

    fn seal_for(
        &mut self,
        to: &DeviceKey,
        header: Header,
        plain: &[u8],
    ) -> Result<SealedEnvelope, CryptoError> {
        if header.from_device != self.device {
            return Err(CryptoError::Rejected);
        }
        let mailbox_key = self.recipient_key(header.to_device, to)?;
        let bound = header.aad();
        let item = SignedItem {
            certificate: self.certificate.clone(),
            signature: self.signing_key.sign(&signed_body(&bound, plain)),
            plain: plain.to_vec(),
        };
        let inner = item
            .serialize_to_vector()
            .map_err(|_| CryptoError::Malformed)?;
        let random = self.randomness.seal_random();
        let ct = MAILBOX_ITEM
            .seal(&mailbox_key, &inner, &bound, random)
            .map_err(|_| CryptoError::Rejected)?;
        Ok(SealedEnvelope { header, ct })
    }

    fn open(&mut self, env: &SealedEnvelope) -> Result<Vec<u8>, CryptoError> {
        if env.header.to_device != self.device {
            return Err(CryptoError::Rejected);
        }
        let bound = env.header.aad();
        let inner = MAILBOX_ITEM
            .open(&self.mailbox_secret, &env.ct, &bound)
            .map_err(|_| CryptoError::Rejected)?;
        let item =
            SignedItem::deserialize_from_vector(&inner).map_err(|_| CryptoError::Malformed)?;
        self.check_sender(env.header.from_device, &bound, &item)?;
        Ok(item.plain)
    }

    /// Judged by `admission`: the newest list seen for `cid` is kept, and each entry's key is
    /// checked under `cid`'s identity and that list. An unpinned account admits nothing.
    fn admit(&mut self, cid: Cid, listing: &Listing) -> Result<Vec<Admission>, CryptoError> {
        let entries = &listing.devices.0;
        let Some((identity, kept)) = self.identities.identity(cid) else {
            return Ok(entries.iter().map(|_| Err(Unverified::Unpinned)).collect());
        };
        let (list, newer) = admission::newest(&identity, kept, listing.revocations.as_ref())?;
        if let (true, Some(list)) = (newer, &list) {
            self.identities.observe(cid, list);
        }
        Ok(entries
            .iter()
            .map(|entry| admission::judge(cid, &identity, list.as_ref(), entry))
            .collect())
    }

    /// A notice the server sealed to this device's mailbox key (the service worker's wake
    /// notices are sealed to its wake key instead, and never reach the agent).
    fn open_notice(&mut self, notice: &SealedNotice) -> Result<Vec<u8>, CryptoError> {
        MAILBOX_NOTICE
            .open(&self.mailbox_secret, &notice.0, b"")
            .map_err(|_| CryptoError::Rejected)
    }
}

#[cfg(test)]
#[path = "device_crypto_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "device_crypto_admit_tests.rs"]
mod admit_tests;
