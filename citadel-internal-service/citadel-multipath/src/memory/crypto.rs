//! A crypto double: no secrecy, but the same two checks real sealing makes.
//!
//! For tests of this crate and of anything built on it: sealing is the device
//! crypto's job (M1), and what the messenger depends on is only that an
//! envelope opens solely on its addressee and that its header cannot be
//! changed in transit. This enforces exactly those two properties, so a
//! routing bug that delivers to the wrong device or a relay that rewrites a seq
//! still fails. It is not cryptography and must never seal real traffic.

use crate::ids::{Cid, DeviceId};
use crate::path::{DeviceKey, Listing, SealedNotice};
use crate::state::{Admission, CryptoError, DeviceCrypto, Unverified};
use crate::wire::{Header, SealedEnvelope};
use alloc::vec::Vec;

pub fn key_of(device: DeviceId) -> DeviceKey {
    let mut k = device.cid.0.to_be_bytes().to_vec();
    k.extend_from_slice(&device.device);
    DeviceKey(k)
}

pub struct MemCrypto(pub DeviceId);

fn seal(to: &DeviceKey, bound: &[u8], plain: &[u8]) -> Vec<u8> {
    let mut ct = Vec::new();
    for part in [&to.0[..], bound] {
        ct.extend_from_slice(&(part.len() as u32).to_be_bytes());
        ct.extend_from_slice(part);
    }
    ct.extend_from_slice(plain);
    ct
}

/// (recipient key, bound header, plaintext)
type Parts<'a> = (&'a [u8], &'a [u8], &'a [u8]);

fn split(ct: &[u8]) -> Result<Parts<'_>, CryptoError> {
    let take = |b: &[u8]| -> Result<(usize, usize), CryptoError> {
        let len: [u8; 4] = b
            .get(..4)
            .and_then(|l| l.try_into().ok())
            .ok_or(CryptoError::Malformed)?;
        let n = u32::from_be_bytes(len) as usize;
        if b.len() < 4 + n {
            Err(CryptoError::Malformed)
        } else {
            Ok((4, 4 + n))
        }
    };
    let (s, e) = take(ct)?;
    let key = &ct[s..e];
    let rest = &ct[e..];
    let (s, e) = take(rest)?;
    Ok((key, &rest[s..e], &rest[e..]))
}

impl MemCrypto {
    pub fn seal_notice(to: DeviceId, notice: &[u8]) -> SealedNotice {
        SealedNotice(seal(&key_of(to), b"notice", notice))
    }
}

impl DeviceCrypto for MemCrypto {
    fn device(&self) -> DeviceId {
        self.0
    }

    fn seal_for(
        &mut self,
        to: &DeviceKey,
        header: Header,
        plain: &[u8],
    ) -> Result<SealedEnvelope, CryptoError> {
        let ct = seal(to, &header.aad(), plain);
        Ok(SealedEnvelope { header, ct })
    }

    fn open(&mut self, env: &SealedEnvelope) -> Result<Vec<u8>, CryptoError> {
        let (key, bound, plain) = split(&env.ct)?;
        if key != key_of(self.0).0.as_slice() || bound != env.header.aad().as_slice() {
            return Err(CryptoError::Rejected);
        }
        Ok(plain.to_vec())
    }

    fn open_notice(&mut self, notice: &SealedNotice) -> Result<Vec<u8>, CryptoError> {
        let (key, bound, plain) = split(&notice.0)?;
        if key != key_of(self.0).0.as_slice() || bound != b"notice" {
            return Err(CryptoError::Rejected);
        }
        Ok(plain.to_vec())
    }

    /// The double's identity check: a device is admitted only under its own key (`key_of`), so a
    /// key the server substituted is skipped. Served lists are not judged here.
    fn admit(&mut self, _: Cid, listing: &Listing) -> Result<Vec<Admission>, CryptoError> {
        Ok(listing
            .devices
            .0
            .iter()
            .map(|e| match e.key == key_of(e.device) {
                true => Ok(()),
                false => Err(Unverified::MailboxKey),
            })
            .collect())
    }
}
