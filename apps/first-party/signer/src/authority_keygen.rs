//! A new Registry Authority key, made so that only GitHub's secret store ever holds its seed.
//!
//! The seed is drawn in memory, its public key derived, and the seed sealed (libsodium's sealed
//! box, which GitHub's secrets API requires) to the organisation's secrets public key. What leaves
//! the process is the public key, its fingerprint and the sealed seed: none of them reveals the
//! seed, and only GitHub, which holds the matching private key, can open it. The seed is never
//! printed, written to a file or put in an environment variable, and is wiped on drop.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use citadel_app_signature::{fingerprint, AppSigningKey, SEED_LEN};
use crypto_box::aead::rand_core::{CryptoRng, RngCore};
use zeroize::Zeroizing;

/// What the key-generation job publishes: nothing secret.
#[derive(Debug, PartialEq, Eq)]
pub struct SealedAuthorityKey {
    /// The ML-DSA-65 verifying key, 3904 hex characters: committed and pinned in the kernel.
    pub public_key: String,
    pub fingerprint: String,
    /// The seed sealed to the organisation's key, standard base64: the secrets API's `encrypted_value`.
    pub encrypted_value: String,
}

/// The organisation's secrets public key, as the API returns it (standard base64 of 32 bytes).
pub fn parse_org_public_key(text: &str) -> Result<crypto_box::PublicKey, String> {
    let bytes = STANDARD
        .decode(text.trim())
        .map_err(|e| format!("the organisation public key is not base64: {e}"))?;
    let bytes: [u8; 32] = bytes
        .try_into()
        .map_err(|_| "the organisation public key is not 32 bytes".to_string())?;
    Ok(crypto_box::PublicKey::from(bytes))
}

/// Seals a new authority seed drawn from `rng` to `org_key`.
pub fn seal_new_authority_key<R: RngCore + CryptoRng>(
    org_key: &crypto_box::PublicKey,
    rng: &mut R,
) -> Result<SealedAuthorityKey, String> {
    let mut seed = Zeroizing::new([0u8; SEED_LEN]);
    rng.fill_bytes(seed.as_mut());
    let public_key = AppSigningKey::from_seed(&seed).public_key_hex();
    // The secret's value is the seed as the signer reads it: 64 lowercase hex characters.
    let seed_hex = Zeroizing::new(hex::encode(seed.as_ref()));
    let sealed = org_key
        .seal(rng, seed_hex.as_bytes())
        .map_err(|e| format!("sealing failed: {e}"))?;
    Ok(SealedAuthorityKey {
        fingerprint: fingerprint(&public_key).map_err(|e| e.to_string())?,
        public_key,
        encrypted_value: STANDARD.encode(sealed),
    })
}
