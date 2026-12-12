//! Proofs over app-held ML-DSA-65 keys (contract formats §4, §5): PQ-DPoP binds a refresh token
//! to the app's key; a client assertion proves a confidential client. Apps compute, servers
//! verify. Both blobs are `u64be(iat) ‖ jti[16] ‖ sig`, base64url.

use crate::codec::{
    base64url_decode, base64url_encode, domain_separated, hmac_sha3_256, put_str16, sha3_256,
    Reader,
};
use crate::keys::{verify, MlDsa65Pk, Signer, SEED_LEN, SIGNATURE_LEN};
use std::fmt;
use zeroize::Zeroizing;

pub const DPOP_DOMAIN: &[u8] = b"pq-oauth-dpop-v1";
pub const CLIENT_ASSERTION_DOMAIN: &[u8] = b"pq-oauth-client-v1";
pub const DPOP_KEY_LABEL: &[u8] = b"pq-oauth-dpop-key-v1";
pub const CLIENT_KEY_LABEL: &[u8] = b"pq-oauth-client-key-v1";
pub const JTI_LEN: usize = 16;

/// An app's key for one role, expanded from a 32-byte seed under that role's label. Wiped on drop.
pub struct AppKey {
    signer: Signer,
}

impl fmt::Debug for AppKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "AppKey({:?})", self.signer.pk())
    }
}

impl AppKey {
    /// The PQ-DPoP key of `seed`.
    pub fn dpop(seed: &[u8; SEED_LEN]) -> Self {
        Self::under(seed, DPOP_KEY_LABEL)
    }

    /// A confidential client's key of `seed`.
    pub fn client(seed: &[u8; SEED_LEN]) -> Self {
        Self::under(seed, CLIENT_KEY_LABEL)
    }

    fn under(seed: &[u8; SEED_LEN], label: &[u8]) -> Self {
        let xi = Zeroizing::new(hmac_sha3_256(seed, &[label]));
        Self {
            signer: Signer::from_xi(&xi),
        }
    }

    pub fn public_key(&self) -> &MlDsa65Pk {
        self.signer.pk()
    }

    /// A PQ-DPoP proof for refreshing `refresh_token` at `htu`.
    pub fn dpop_proof(
        &self,
        htu: &str,
        refresh_token: &str,
        iat: u64,
        jti: &[u8; JTI_LEN],
    ) -> Option<String> {
        let message = dpop_message(htu, refresh_token, iat, jti)?;
        Some(blob(iat, jti, &self.signer.sign(&message)))
    }

    /// A client assertion for `client_id` at `endpoint`.
    pub fn client_assertion(
        &self,
        client_id: &str,
        endpoint: &str,
        iat: u64,
        jti: &[u8; JTI_LEN],
    ) -> Option<String> {
        let message = assertion_message(client_id, endpoint, iat, jti)?;
        Some(blob(iat, jti, &self.signer.sign(&message)))
    }
}

fn blob(iat: u64, jti: &[u8; JTI_LEN], sig: &[u8]) -> String {
    let mut bytes = Vec::with_capacity(8 + JTI_LEN + sig.len());
    bytes.extend_from_slice(&iat.to_be_bytes());
    bytes.extend_from_slice(jti);
    bytes.extend_from_slice(sig);
    base64url_encode(&bytes)
}

/// The signed message of a PQ-DPoP proof; `None` for a field a u16 cannot count.
pub fn dpop_message(
    htu: &str,
    refresh_token: &str,
    iat: u64,
    jti: &[u8; JTI_LEN],
) -> Option<Vec<u8>> {
    let mut body = Vec::new();
    put_str16(&mut body, "POST").ok()?;
    put_str16(&mut body, htu).ok()?;
    body.extend_from_slice(&iat.to_be_bytes());
    body.extend_from_slice(jti);
    body.extend_from_slice(&sha3_256(&[refresh_token.as_bytes()]));
    Some(domain_separated(DPOP_DOMAIN, &body))
}

/// The signed message of a client assertion.
pub fn assertion_message(
    client_id: &str,
    endpoint: &str,
    iat: u64,
    jti: &[u8; JTI_LEN],
) -> Option<Vec<u8>> {
    let mut body = Vec::new();
    put_str16(&mut body, client_id).ok()?;
    put_str16(&mut body, endpoint).ok()?;
    body.extend_from_slice(&iat.to_be_bytes());
    body.extend_from_slice(jti);
    Some(domain_separated(CLIENT_ASSERTION_DOMAIN, &body))
}

/// A proof blob's parts, before its signature is checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenedProof {
    pub iat: u64,
    pub jti: [u8; JTI_LEN],
    pub sig: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProofError {
    Malformed(String),
    /// `|now − iat|` exceeds the allowed skew.
    OutOfWindow {
        iat: u64,
        now: u64,
    },
    BadSignature,
}

impl fmt::Display for ProofError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed(why) => write!(f, "the proof is malformed: {why}"),
            Self::OutOfWindow { iat, now } => {
                write!(f, "the proof was made at {iat}, now is {now}")
            }
            Self::BadSignature => f.write_str("the proof's signature does not verify"),
        }
    }
}

impl std::error::Error for ProofError {}

pub fn open_proof(text: &str) -> Result<OpenedProof, ProofError> {
    let bytes = base64url_decode(text).map_err(ProofError::Malformed)?;
    let mut reader = Reader::new(&bytes);
    let iat = reader.u64("iat").map_err(ProofError::Malformed)?;
    let jti = reader
        .array::<JTI_LEN>("jti")
        .map_err(ProofError::Malformed)?;
    let sig = reader
        .take(SIGNATURE_LEN, "sig")
        .map_err(ProofError::Malformed)?
        .to_vec();
    reader.finish().map_err(ProofError::Malformed)?;
    Ok(OpenedProof { iat, jti, sig })
}

fn in_window(iat: u64, now: u64, skew: u64) -> Result<(), ProofError> {
    if iat.abs_diff(now) > skew {
        return Err(ProofError::OutOfWindow { iat, now });
    }
    Ok(())
}

/// Checks a PQ-DPoP proof under the family's key; the caller checks the `jti` for replay.
pub fn verify_dpop_proof(
    pk: &MlDsa65Pk,
    proof: &str,
    htu: &str,
    refresh_token: &str,
    now: u64,
    skew: u64,
) -> Result<OpenedProof, ProofError> {
    let opened = open_proof(proof)?;
    in_window(opened.iat, now, skew)?;
    let message = dpop_message(htu, refresh_token, opened.iat, &opened.jti)
        .ok_or_else(|| ProofError::Malformed("a field is too long".into()))?;
    verify(pk, &message, &opened.sig).map_err(|_| ProofError::BadSignature)?;
    Ok(opened)
}

/// Checks a client assertion under the registered key; the caller checks the `jti` for replay.
pub fn verify_client_assertion(
    pk: &MlDsa65Pk,
    assertion: &str,
    client_id: &str,
    endpoint: &str,
    now: u64,
    skew: u64,
) -> Result<OpenedProof, ProofError> {
    let opened = open_proof(assertion)?;
    in_window(opened.iat, now, skew)?;
    let message = assertion_message(client_id, endpoint, opened.iat, &opened.jti)
        .ok_or_else(|| ProofError::Malformed("a field is too long".into()))?;
    verify(pk, &message, &opened.sig).map_err(|_| ProofError::BadSignature)?;
    Ok(opened)
}

#[cfg(test)]
#[path = "proofs_tests.rs"]
mod tests;
