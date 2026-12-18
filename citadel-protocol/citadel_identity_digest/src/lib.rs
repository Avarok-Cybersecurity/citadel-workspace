//! The digest of a Citadel identity key: `SHA3-256("citadel-identity-fp-v1" ‖ 0x00 ‖ pk)` over
//! the encoded ML-DSA-65 public key. One derivation for both of its users: the identity crate,
//! whose fingerprint is its first ten bytes, and the protocol, which resumes a link under its
//! responder's digest (reattach v3), a server's for C2S and a peer's account key for P2P.

#![no_std]
#![forbid(unsafe_code)]

use sha3::{Digest, Sha3_256};

/// Domain of the identity digest.
pub const FINGERPRINT_DOMAIN: &[u8] = b"citadel-identity-fp-v1";

/// The digest of the encoded identity public key `pk`.
pub fn identity_digest(pk: &[u8]) -> [u8; 32] {
    Sha3_256::new()
        .chain_update(FINGERPRINT_DOMAIN)
        .chain_update([0])
        .chain_update(pk)
        .finalize()
        .into()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The digest is over the domain, a zero byte and the key, in that order: a known answer.
    #[test]
    fn the_digest_is_the_domain_a_zero_and_the_key() {
        let mut framed = [0u8; 22 + 1 + 3];
        framed[..22].copy_from_slice(FINGERPRINT_DOMAIN);
        framed[23..].copy_from_slice(&[1, 2, 3]);
        let expected: [u8; 32] = Sha3_256::digest(framed).into();
        assert_eq!(identity_digest(&[1, 2, 3]), expected);
        assert_ne!(identity_digest(&[1, 2, 3]), identity_digest(&[1, 2, 4]));
    }
}
