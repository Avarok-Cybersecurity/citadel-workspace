//! A wake notice sealed to a device's ML-KEM-768 key.
//!
//! ```text
//! sealed = MAGIC ‖ VERSION ‖ kem_ciphertext (1088) ‖ ChaCha20-Poly1305(key, nonce 0, aad = MAGIC ‖ VERSION, notice)
//! key    = SHA3-256(DOMAIN ‖ 0x00 ‖ shared_secret ‖ kem_ciphertext)
//! ```
//!
//! Every seal encapsulates afresh, so each key encrypts exactly one message and a fixed nonce is
//! safe. A wrong secret key decapsulates to an unrelated secret (ML-KEM's implicit rejection) and
//! the tag fails; anything without the header (a bare notice, the layer missing) is refused before
//! any decapsulation.

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::ChaCha20Poly1305;
use libcrux_ml_kem::mlkem768::{self, MlKem768Ciphertext, MlKem768PrivateKey, MlKem768PublicKey};
use sha3::{Digest, Sha3_256};

mod abi;
mod notice_abi;

/// The byte that says "a sealed wake notice": not a notice wire version (those start at 0x01).
pub const MAGIC: u8 = 0xC5;
pub const VERSION: u8 = 0x01;
const HEADER: [u8; 2] = [MAGIC, VERSION];
pub const DOMAIN: &[u8] = b"citadel-wake-seal-v1";
pub const PUBLIC_KEY_LEN: usize = 1184;
pub const SECRET_KEY_LEN: usize = 2400;
pub const CIPHERTEXT_LEN: usize = 1088;
pub const KEYGEN_RANDOM_LEN: usize = 64;
pub const SEAL_RANDOM_LEN: usize = 32;
const TAG_LEN: usize = 16;
/// What sealing adds to a notice.
pub const OVERHEAD: usize = HEADER.len() + CIPHERTEXT_LEN + TAG_LEN;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SealError {
    /// Not an encoded ML-KEM-768 public key (wrong length, or fails FIPS 203's modulus check).
    BadPublicKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenError {
    /// The secret key is not ML-KEM-768's length.
    BadSecretKey,
    /// No sealed-notice header, or too short to hold one: the inner layer is missing.
    NotSealed,
    /// The tag does not verify: sealed to another key, or altered.
    Rejected,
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

/// Whether `bytes` is a public key a notice can be sealed to.
pub fn check_public_key(bytes: &[u8]) -> Result<(), SealError> {
    public_key(bytes).map(|_| ())
}

fn cipher(shared_secret: &[u8; 32], ciphertext: &[u8]) -> ChaCha20Poly1305 {
    let mut digest = Sha3_256::new();
    digest.update(DOMAIN);
    digest.update([0u8]);
    digest.update(shared_secret);
    digest.update(ciphertext);
    ChaCha20Poly1305::new(&digest.finalize())
}

const NONCE: [u8; 12] = [0; 12];

/// `notice` sealed to `public_key`, with 32 random bytes for the encapsulation.
pub fn seal(
    public_key_bytes: &[u8],
    notice: &[u8],
    randomness: [u8; SEAL_RANDOM_LEN],
) -> Result<Vec<u8>, SealError> {
    let key = public_key(public_key_bytes)?;
    let (ciphertext, shared_secret) = mlkem768::encapsulate(&key, randomness);
    let body = cipher(&shared_secret, ciphertext.as_ref())
        .encrypt(
            (&NONCE).into(),
            Payload {
                msg: notice,
                aad: &HEADER,
            },
        )
        .expect("ChaCha20-Poly1305 encrypts any message under 256 GiB");
    let mut sealed = Vec::with_capacity(OVERHEAD + notice.len());
    sealed.extend_from_slice(&HEADER);
    sealed.extend_from_slice(ciphertext.as_ref());
    sealed.extend_from_slice(&body);
    Ok(sealed)
}

/// The notice inside `sealed`, if `secret_key` is the key it was sealed to.
pub fn open(secret_key_bytes: &[u8], sealed: &[u8]) -> Result<Vec<u8>, OpenError> {
    let key =
        MlKem768PrivateKey::try_from(secret_key_bytes).map_err(|_| OpenError::BadSecretKey)?;
    if sealed.len() < OVERHEAD || sealed[..HEADER.len()] != HEADER {
        return Err(OpenError::NotSealed);
    }
    let (ciphertext, body) = sealed[HEADER.len()..].split_at(CIPHERTEXT_LEN);
    let ciphertext = MlKem768Ciphertext::try_from(ciphertext).map_err(|_| OpenError::NotSealed)?;
    let shared_secret = mlkem768::decapsulate(&key, &ciphertext);
    cipher(&shared_secret, ciphertext.as_ref())
        .decrypt(
            (&NONCE).into(),
            Payload {
                msg: body,
                aad: &HEADER,
            },
        )
        .map_err(|_| OpenError::Rejected)
}

#[cfg(test)]
mod notice_abi_tests;
#[cfg(test)]
mod tests;
