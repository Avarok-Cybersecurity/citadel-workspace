//! The server's ML-DSA-44 wake key: expanded from the identity seed under its own label, so it is
//! never the identity key and needs no secret of its own (`xi = HMAC-SHA3-256(seed, label)`, as
//! `citadel_identity::ServerKey` derives the identity key).

use citadel_wake_notice::NOTICE_CONTEXT;
use hmac::{Hmac, Mac};
use ml_dsa::{Keypair, MlDsa44, Seed, SigningKey};
use sha3::Sha3_256;
use zeroize::Zeroize;

const WAKE_KEY_LABEL: &[u8] = b"citadel-wake-notice-sign-v1";

pub struct WakeSigningKey {
    key: SigningKey<MlDsa44>,
}

impl WakeSigningKey {
    pub fn from_identity_seed(seed: &[u8; 32]) -> Self {
        let mut kdf = <Hmac<Sha3_256> as Mac>::new_from_slice(seed)
            .unwrap_or_else(|_| unreachable!("HMAC accepts every key length"));
        kdf.update(WAKE_KEY_LABEL);
        let mut xi = Seed::default();
        xi.copy_from_slice(&kdf.finalize().into_bytes());
        let key = SigningKey::<MlDsa44>::from_seed(&xi);
        xi.as_mut_slice().zeroize();
        Self { key }
    }

    /// The encoded verifying key a device checks notices with.
    pub fn verifying_key(&self) -> Vec<u8> {
        self.key.verifying_key().encode().as_slice().to_vec()
    }

    pub fn sign(&self, message: &[u8]) -> Result<Vec<u8>, String> {
        let signature = self
            .key
            .expanded_key()
            .sign_deterministic(message, NOTICE_CONTEXT)
            .map_err(|_| "the wake notice could not be signed".to_string())?;
        Ok(signature.encode().as_slice().to_vec())
    }
}
