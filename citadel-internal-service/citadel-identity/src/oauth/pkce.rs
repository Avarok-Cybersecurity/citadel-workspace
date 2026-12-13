//! SHA3-256 PKCE (contract formats §2). `code_challenge = b64url(SHA3-256(ascii verifier))`.

use crate::codec::{base64url_decode, base64url_encode, sha3_256};
use std::fmt;

/// A verifier is base64url of 32 bytes: exactly 43 characters.
pub const VERIFIER_LEN: usize = 43;
const VERIFIER_BYTES: usize = 32;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PkceError {
    /// Not base64url of exactly 32 bytes.
    MalformedVerifier,
    MalformedChallenge,
}

impl fmt::Display for PkceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MalformedVerifier => {
                f.write_str("the code verifier is not 32 bytes of base64url")
            }
            Self::MalformedChallenge => {
                f.write_str("the code challenge is not a SHA3-256 digest in base64url")
            }
        }
    }
}

impl std::error::Error for PkceError {}

fn is_32_bytes(text: &str) -> bool {
    text.len() == VERIFIER_LEN && base64url_decode(text).is_ok_and(|b| b.len() == VERIFIER_BYTES)
}

/// The challenge for `verifier`, which must be 32 bytes of base64url.
pub fn code_challenge(verifier: &str) -> Result<String, PkceError> {
    if !is_32_bytes(verifier) {
        return Err(PkceError::MalformedVerifier);
    }
    Ok(base64url_encode(&sha3_256(&[verifier.as_bytes()])))
}

/// Checks that `challenge` has the shape of a challenge.
pub fn check_challenge_shape(challenge: &str) -> Result<(), PkceError> {
    if is_32_bytes(challenge) {
        Ok(())
    } else {
        Err(PkceError::MalformedChallenge)
    }
}

/// Whether `verifier` hashes to `challenge`, compared in constant time over the digests.
pub fn challenge_matches(verifier: &str, challenge: &str) -> bool {
    let Ok(computed) = code_challenge(verifier) else {
        return false;
    };
    constant_time_eq(computed.as_bytes(), challenge.as_bytes())
}

/// Constant time for equal lengths; a length mismatch is not secret (both are fixed 43).
pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let diff = a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y));
    // Read through a volatile-ish barrier so the fold is not turned into an early return.
    std::hint::black_box(diff) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    const VERIFIER: &str = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

    #[test]
    fn the_challenge_is_sha3_of_the_ascii_verifier() {
        let challenge = code_challenge(VERIFIER).unwrap();
        let expected = base64url_encode(&sha3_256(&[VERIFIER.as_bytes()]));
        assert_eq!(challenge, expected);
        assert!(challenge_matches(VERIFIER, &challenge));
        check_challenge_shape(&challenge).unwrap();
    }

    #[test]
    fn a_wrong_or_malformed_verifier_does_not_match() {
        let challenge = code_challenge(VERIFIER).unwrap();
        let other = "eBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert!(!challenge_matches(other, &challenge));
        assert!(!challenge_matches("short", &challenge));
        assert_eq!(code_challenge("short"), Err(PkceError::MalformedVerifier));
        assert!(check_challenge_shape("not-a-digest").is_err());
    }
}
