//! The ID token (contract formats §6): a compact JWS, `alg: "ML-DSA-65"`, signed by the
//! workspace's server key. The signing input is signed as is (JOSE), which cannot collide with
//! the key's other messages: those all start with an ASCII `citadel-…` label and `0x00`, while
//! a signing input is base64url and `.` only and starts with `eyJ`. `sign_id_token` refuses any
//! other shape, so the argument holds by construction, not by convention.

use super::grants::Grant;
use super::ID_TOKEN_ALG;
use crate::codec::{base64url_decode, base64url_encode};
use crate::keys::{fingerprint, verify, MlDsa65Pk};
use crate::server::ServerKey;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fmt;

pub const ID_TOKEN_TYP: &str = "citadel-id+jwt";
/// A token longer than this is refused before anything is decoded.
pub const MAX_ID_TOKEN_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IdClaims {
    pub iss: String,
    pub aud: String,
    pub sub: String,
    pub iat: u64,
    pub exp: u64,
    pub auth_time: u64,
    pub nonce: String,
    pub grants: BTreeSet<Grant>,
    pub gid: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preferred_username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub citadel_idfp: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Header {
    alg: String,
    typ: String,
    kid: String,
}

fn header_for(pk: &MlDsa65Pk) -> String {
    let header = Header {
        alg: ID_TOKEN_ALG.into(),
        typ: ID_TOKEN_TYP.into(),
        kid: fingerprint(pk),
    };
    serde_json::to_string(&header).unwrap_or_else(|_| unreachable!("three strings serialise"))
}

/// Whether `input` has a JWS signing input's shape: `eyJ…` `.` `…`, base64url and one `.` only.
fn is_signing_input(input: &str) -> bool {
    input.starts_with("eyJ")
        && input.bytes().filter(|b| *b == b'.').count() == 1
        && input
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

impl ServerKey {
    /// The signed token for `claims`. `None` only if the claims do not serialise, which they
    /// always do; the shape check below can therefore never fail for real input.
    pub fn sign_id_token(&self, claims: &IdClaims) -> Option<String> {
        let header = base64url_encode(header_for(self.public_key()).as_bytes());
        let body = base64url_encode(serde_json::to_string(claims).ok()?.as_bytes());
        let input = format!("{header}.{body}");
        if !is_signing_input(&input) {
            return None;
        }
        let sig = self.signer.sign(input.as_bytes());
        Some(format!("{input}.{}", base64url_encode(&sig)))
    }
}

/// What the verifier expects.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IdTokenExpect<'a> {
    pub issuer: &'a str,
    pub client_id: &'a str,
    /// The nonce the caller sent, when it holds one.
    pub nonce: Option<&'a str>,
    /// Explicit: there is no default skew.
    pub clock_skew_s: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IdTokenError {
    Malformed(String),
    /// Any header but the exact one: another `alg` or `typ`, an extra member.
    WrongHeader,
    /// Signed by a key other than the pinned one.
    WrongKey,
    BadSignature,
    WrongIssuer,
    WrongAudience,
    Expired,
    NotYetValid,
    WrongNonce,
}

impl fmt::Display for IdTokenError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed(why) => write!(f, "the ID token is malformed: {why}"),
            Self::WrongHeader => {
                f.write_str("the ID token's header is not ML-DSA-65 citadel-id+jwt")
            }
            Self::WrongKey => f.write_str("the ID token names a key other than the pinned one"),
            Self::BadSignature => f.write_str("the ID token's signature does not verify"),
            Self::WrongIssuer => f.write_str("the ID token is from another issuer"),
            Self::WrongAudience => f.write_str("the ID token is for another app"),
            Self::Expired => f.write_str("the ID token has expired"),
            Self::NotYetValid => f.write_str("the ID token is issued in the future"),
            Self::WrongNonce => f.write_str("the ID token answers another sign-in"),
        }
    }
}

impl std::error::Error for IdTokenError {}

fn part(text: &str, what: &str) -> Result<Vec<u8>, IdTokenError> {
    base64url_decode(text).map_err(|e| IdTokenError::Malformed(format!("{what}: {e}")))
}

/// Verifies `token` under the pinned `pk`, refusing in the contract's fixed order.
pub fn verify_id_token(
    token: &str,
    pk: &MlDsa65Pk,
    expect: &IdTokenExpect<'_>,
    now_s: u64,
) -> Result<IdClaims, IdTokenError> {
    if token.len() > MAX_ID_TOKEN_BYTES {
        return Err(IdTokenError::Malformed("too long".into()));
    }
    let mut parts = token.split('.');
    let (Some(h), Some(c), Some(s), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(IdTokenError::Malformed("not three parts".into()));
    };
    let (header, claims, sig) = (
        part(h, "header")?,
        part(c, "claims")?,
        part(s, "signature")?,
    );
    let parsed: Header = serde_json::from_slice(&header).map_err(|_| IdTokenError::WrongHeader)?;
    if parsed.alg != ID_TOKEN_ALG || parsed.typ != ID_TOKEN_TYP {
        return Err(IdTokenError::WrongHeader);
    }
    if parsed.kid != fingerprint(pk) {
        return Err(IdTokenError::WrongKey);
    }
    if header != header_for(pk).as_bytes() {
        return Err(IdTokenError::WrongHeader);
    }
    let input = &token[..h.len() + 1 + c.len()];
    verify(pk, input.as_bytes(), &sig).map_err(|_| IdTokenError::BadSignature)?;
    let claims: IdClaims = serde_json::from_slice(&claims)
        .map_err(|e| IdTokenError::Malformed(format!("claims: {e}")))?;
    if claims.iss != expect.issuer {
        return Err(IdTokenError::WrongIssuer);
    }
    if claims.aud != expect.client_id {
        return Err(IdTokenError::WrongAudience);
    }
    if claims.exp.saturating_add(expect.clock_skew_s) <= now_s {
        return Err(IdTokenError::Expired);
    }
    if claims.iat > now_s.saturating_add(expect.clock_skew_s) {
        return Err(IdTokenError::NotYetValid);
    }
    if expect.nonce.is_some_and(|nonce| nonce != claims.nonce) {
        return Err(IdTokenError::WrongNonce);
    }
    Ok(claims)
}

#[cfg(test)]
#[path = "id_token_tests.rs"]
mod tests;
