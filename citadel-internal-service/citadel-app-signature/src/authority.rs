//! The Registry Authority's two signatures, made after the author's and under the authority's
//! own ML-DSA-65 key.
//!
//! # The countersignature
//!
//! ```text
//! b"citadel-registry-authority-v1\0" || id || b"\0" || version || b"\0"
//!   || sha256(manifest bytes) || sha256(author signature bytes) || sha256(author public key bytes)
//! ```
//!
//! It vouches that the release came through the registry: this manifest, signed by this author
//! with this key. Binding the author's signature and key means a countersignature cannot be moved
//! onto a different author's signature of the same manifest.
//!
//! # The list signature
//!
//! ```text
//! b"citadel-registry-list-v1\0" || sha256(list bytes)
//! ```
//!
//! Over the exact bytes `GET /apps/list` serves. Each domain differs from the author's
//! (`citadel-app-v1\0`) and every other in this codebase, so no signature serves two purposes.

use crate::{
    public_key_bytes, release_message, sha256, signature_bytes, verify_message, AppSigningKey,
    Refusal,
};

pub const COUNTERSIGNATURE_DOMAIN: &[u8] = b"citadel-registry-authority-v1\0";
pub const LIST_DOMAIN: &[u8] = b"citadel-registry-list-v1\0";

/// A release as its author signed it: what the authority countersigns.
#[derive(Debug, Clone, Copy)]
pub struct AuthoredRelease<'a> {
    pub id: &'a str,
    pub version: &'a str,
    /// The manifest's exact published bytes.
    pub manifest: &'a [u8],
    /// The author's ML-DSA-65 verifying key, hex.
    pub author_key: &'a str,
    /// The author's `app.mldsa.sig` text.
    pub author_signature: &'a str,
}

/// The bytes the authority signs for `release`.
pub fn countersigned_message(release: &AuthoredRelease<'_>) -> Result<Vec<u8>, Refusal> {
    let mut message = release_message(COUNTERSIGNATURE_DOMAIN, release.id, release.version)?;
    message.extend_from_slice(&sha256(release.manifest));
    message.extend_from_slice(&sha256(&signature_bytes(release.author_signature)?));
    message.extend_from_slice(&sha256(&public_key_bytes(release.author_key)?));
    Ok(message)
}

/// The bytes the authority signs for a list.
pub fn list_message(list: &[u8]) -> Vec<u8> {
    let mut message = LIST_DOMAIN.to_vec();
    message.extend_from_slice(&sha256(list));
    message
}

impl AppSigningKey {
    /// The authority's countersignature over `release`, in hex.
    pub fn countersign(&self, release: &AuthoredRelease<'_>) -> Result<String, Refusal> {
        Ok(self.sign_message(&countersigned_message(release)?))
    }

    /// The authority's signature over a list's exact bytes, in hex.
    pub fn sign_list(&self, list: &[u8]) -> String {
        self.sign_message(&list_message(list))
    }
}

/// Accepts only `authority_key`'s countersignature over `release`.
pub fn verify_countersignature(
    authority_key: &str,
    release: &AuthoredRelease<'_>,
    countersignature: &str,
) -> Result<(), Refusal> {
    verify_message(
        authority_key,
        &countersigned_message(release)?,
        countersignature,
    )
}

/// Accepts only `authority_key`'s signature over `list`'s exact bytes.
pub fn verify_list(authority_key: &str, list: &[u8], signature: &str) -> Result<(), Refusal> {
    verify_message(authority_key, &list_message(list), signature)
}
