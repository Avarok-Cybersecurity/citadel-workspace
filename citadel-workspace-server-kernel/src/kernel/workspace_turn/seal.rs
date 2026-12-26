//! Secrets at rest: what an admin types into a workspace TURN server's credentials, sealed
//! before it reaches storage and opened only to mint or hand out relay credentials.
//!
//! XChaCha20-Poly1305 with a random 192-bit nonce per seal, so one long-lived key never repeats
//! a nonce. The key is 256 bits, derived from the server identity's seed (the one secret every
//! host already keeps for the server: an owner-only key file natively, the Durable Object's
//! storage hosted) with HMAC-SHA3-256 under a label of its own, so it is independent of the
//! identity's signing key. Symmetric only: post-quantum policy rules out a classical public-key
//! primitive, and none is needed.
//!
//! The associated data binds a sealed blob to the record it was sealed for, so a blob copied
//! onto another server's record does not open.

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hmac::{Hmac, Mac};
use sha3::Sha3_256;

const KEY_LABEL: &[u8] = b"citadel-workspace/at-rest-seal/v1";
const VERSION: u8 = 1;
const NONCE_LEN: usize = 24;

/// The server's at-rest key. Not `Debug`, not `Clone` into logs, never serialised.
pub struct AtRestKey {
    cipher: XChaCha20Poly1305,
}

impl AtRestKey {
    pub fn from_identity_seed(seed: &[u8; 32]) -> Self {
        let mut kdf = <Hmac<Sha3_256> as Mac>::new_from_slice(seed)
            .unwrap_or_else(|_| unreachable!("HMAC accepts every key length"));
        kdf.update(KEY_LABEL);
        let key: [u8; 32] = kdf.finalize().into_bytes().into();
        Self {
            cipher: XChaCha20Poly1305::new((&key).into()),
        }
    }

    /// `version ‖ nonce ‖ ciphertext+tag`.
    pub fn seal(&self, plaintext: &[u8], bound_to: &[u8]) -> Result<Vec<u8>, String> {
        let mut nonce = XNonce::default();
        getrandom::fill(&mut nonce).map_err(|e| format!("no randomness to seal with: {e}"))?;
        let sealed = self
            .cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: plaintext,
                    aad: bound_to,
                },
            )
            .map_err(|_| "sealing failed".to_string())?;
        let mut out = Vec::with_capacity(1 + NONCE_LEN + sealed.len());
        out.push(VERSION);
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&sealed);
        Ok(out)
    }

    pub fn open(&self, blob: &[u8], bound_to: &[u8]) -> Result<Vec<u8>, String> {
        let (&version, rest) = blob.split_first().ok_or("a sealed secret is empty")?;
        if version != VERSION || rest.len() < NONCE_LEN {
            return Err("a sealed secret is not in a known form".to_string());
        }
        let (nonce, sealed) = rest.split_at(NONCE_LEN);
        let nonce = XNonce::try_from(nonce).map_err(|_| "a sealed secret's nonce is malformed")?;
        self.cipher
            .decrypt(
                &nonce,
                Payload {
                    msg: sealed,
                    aad: bound_to,
                },
            )
            .map_err(|_| "a sealed secret did not open under this server's key".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::AtRestKey;

    #[test]
    fn a_sealed_secret_opens_only_with_its_key_and_its_record() {
        let key = AtRestKey::from_identity_seed(&[7; 32]);
        let blob = key.seal(b"hunter2-turn-secret", b"server-a").unwrap();
        assert!(!blob.windows(b"hunter2".len()).any(|w| w == b"hunter2"));
        assert_eq!(
            key.open(&blob, b"server-a").unwrap(),
            b"hunter2-turn-secret"
        );
        assert!(key.open(&blob, b"server-b").is_err(), "bound to its record");
        let other = AtRestKey::from_identity_seed(&[8; 32]);
        assert!(
            other.open(&blob, b"server-a").is_err(),
            "another server's key"
        );
        let mut tampered = blob.clone();
        *tampered.last_mut().unwrap() ^= 1;
        assert!(key.open(&tampered, b"server-a").is_err(), "tampered");
    }

    #[test]
    fn each_seal_draws_a_fresh_nonce() {
        let key = AtRestKey::from_identity_seed(&[7; 32]);
        assert_ne!(
            key.seal(b"same", b"r").unwrap(),
            key.seal(b"same", b"r").unwrap()
        );
    }
}
