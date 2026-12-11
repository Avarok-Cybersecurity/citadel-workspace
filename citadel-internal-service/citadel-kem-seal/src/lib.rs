//! One message sealed to an ML-KEM-768 public key, under a scheme's own domain and header.
//!
//! ```text
//! sealed = header ‖ kem_ciphertext (1088) ‖ ChaCha20-Poly1305(key, nonce 0, aad = header ‖ bound, message)
//! key    = SHA3-256(domain ‖ 0x00 ‖ shared_secret ‖ kem_ciphertext)
//! ```
//!
//! Every seal encapsulates afresh, so each key encrypts exactly one message and a fixed nonce is
//! safe. A wrong secret key decapsulates to an unrelated secret (ML-KEM's implicit rejection) and
//! the tag fails; anything without the scheme's header is refused before any decapsulation.
//! `bound` is authenticated, not carried: the opener supplies the same bytes. The wake notice
//! (citadel-wake-seal) binds nothing; a mailbox item binds its envelope header.
#![no_std]

extern crate alloc;

use alloc::vec::Vec;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::ChaCha20Poly1305;
use libcrux_ml_kem::mlkem768::{self, MlKem768Ciphertext, MlKem768PrivateKey, MlKem768PublicKey};
use sha3::{Digest, Sha3_256};

pub const PUBLIC_KEY_LEN: usize = 1184;
pub const SECRET_KEY_LEN: usize = 2400;
pub const CIPHERTEXT_LEN: usize = 1088;
pub const KEYGEN_RANDOM_LEN: usize = 64;
pub const SEAL_RANDOM_LEN: usize = 32;
const TAG_LEN: usize = 16;
const NONCE: [u8; 12] = [0; 12];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SealError {
    /// Not an encoded ML-KEM-768 public key (wrong length, or fails FIPS 203's modulus check).
    BadPublicKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenError {
    /// The secret key is not ML-KEM-768's length.
    BadSecretKey,
    /// Not this scheme's header, or too short to hold one.
    NotSealed,
    /// The tag does not verify: sealed to another key, altered, or bound to other bytes.
    Rejected,
}

/// A sealing scheme: the KDF's domain and the header every sealed message starts with.
#[derive(Debug, Clone, Copy)]
pub struct Scheme {
    pub domain: &'static [u8],
    pub header: [u8; 2],
}

/// A device's key pair from 64 random bytes: (public, secret).
pub fn keypair(randomness: [u8; KEYGEN_RANDOM_LEN]) -> (Vec<u8>, Vec<u8>) {
    let pair = mlkem768::generate_key_pair(randomness);
    (
        pair.public_key().as_slice().to_vec(),
        pair.private_key().as_slice().to_vec(),
    )
}

fn public_key(bytes: &[u8]) -> Result<MlKem768PublicKey, SealError> {
    let key = MlKem768PublicKey::try_from(bytes).map_err(|_| SealError::BadPublicKey)?;
    if mlkem768::validate_public_key(&key) {
        Ok(key)
    } else {
        Err(SealError::BadPublicKey)
    }
}

// FIPS 203's decapsulation key: dk_PKE (384·k) ‖ ek ‖ H(ek) ‖ z.
const SECRET_PUBLIC_AT: usize = 1152;
const SECRET_HASH_AT: usize = SECRET_PUBLIC_AT + PUBLIC_KEY_LEN;

/// The public key a secret key carries, once FIPS 203's hash check on it passes: the secret is
/// the one record a device keeps, and its public half is read from it, never kept beside it.
pub fn public_key_of(secret_key_bytes: &[u8]) -> Result<Vec<u8>, OpenError> {
    if secret_key_bytes.len() != SECRET_KEY_LEN {
        return Err(OpenError::BadSecretKey);
    }
    let public = &secret_key_bytes[SECRET_PUBLIC_AT..SECRET_HASH_AT];
    let hash = &secret_key_bytes[SECRET_HASH_AT..SECRET_HASH_AT + 32];
    if Sha3_256::digest(public).as_slice() != hash || public_key(public).is_err() {
        return Err(OpenError::BadSecretKey);
    }
    Ok(public.to_vec())
}

/// Whether `bytes` is a public key a message can be sealed to.
pub fn check_public_key(bytes: &[u8]) -> Result<(), SealError> {
    public_key(bytes).map(|_| ())
}

impl Scheme {
    /// What sealing adds to a message.
    pub const fn overhead(&self) -> usize {
        self.header.len() + CIPHERTEXT_LEN + TAG_LEN
    }

    fn cipher(&self, shared_secret: &[u8; 32], ciphertext: &[u8]) -> ChaCha20Poly1305 {
        let mut digest = Sha3_256::new();
        digest.update(self.domain);
        digest.update([0u8]);
        digest.update(shared_secret);
        digest.update(ciphertext);
        ChaCha20Poly1305::new(&digest.finalize())
    }

    fn aad(&self, bound: &[u8]) -> Vec<u8> {
        let mut aad = Vec::with_capacity(self.header.len() + bound.len());
        aad.extend_from_slice(&self.header);
        aad.extend_from_slice(bound);
        aad
    }

    /// `message` sealed to `public_key`, binding `bound`, with 32 random bytes for the
    /// encapsulation.
    pub fn seal(
        &self,
        public_key_bytes: &[u8],
        message: &[u8],
        bound: &[u8],
        randomness: [u8; SEAL_RANDOM_LEN],
    ) -> Result<Vec<u8>, SealError> {
        let key = public_key(public_key_bytes)?;
        let (ciphertext, shared_secret) = mlkem768::encapsulate(&key, randomness);
        let aad = self.aad(bound);
        let body = self
            .cipher(&shared_secret, ciphertext.as_ref())
            .encrypt(
                (&NONCE).into(),
                Payload {
                    msg: message,
                    aad: &aad,
                },
            )
            .expect("ChaCha20-Poly1305 encrypts any message under 256 GiB");
        let mut sealed = Vec::with_capacity(self.overhead() + message.len());
        sealed.extend_from_slice(&self.header);
        sealed.extend_from_slice(ciphertext.as_ref());
        sealed.extend_from_slice(&body);
        Ok(sealed)
    }

    /// The message inside `sealed`, if `secret_key` is the key it was sealed to and `bound` is
    /// what it was bound to.
    pub fn open(
        &self,
        secret_key_bytes: &[u8],
        sealed: &[u8],
        bound: &[u8],
    ) -> Result<Vec<u8>, OpenError> {
        let key =
            MlKem768PrivateKey::try_from(secret_key_bytes).map_err(|_| OpenError::BadSecretKey)?;
        let header = self.header.len();
        if sealed.len() < self.overhead() || sealed[..header] != self.header {
            return Err(OpenError::NotSealed);
        }
        let (ciphertext, body) = sealed[header..].split_at(CIPHERTEXT_LEN);
        let ciphertext =
            MlKem768Ciphertext::try_from(ciphertext).map_err(|_| OpenError::NotSealed)?;
        let shared_secret = mlkem768::decapsulate(&key, &ciphertext);
        let aad = self.aad(bound);
        self.cipher(&shared_secret, ciphertext.as_ref())
            .decrypt(
                (&NONCE).into(),
                Payload {
                    msg: body,
                    aad: &aad,
                },
            )
            .map_err(|_| OpenError::Rejected)
    }
}

#[cfg(test)]
mod tests;
