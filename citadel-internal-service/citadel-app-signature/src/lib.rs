//! The ML-DSA-65 (FIPS 204) signature a publisher makes over a Citadel app: the one definition
//! of what is signed, shared by the publisher's signing tool, the workspace server (which
//! verifies before it stores an artifact), the browser wasm client and the native agent (which
//! verify again before instantiating). Verification is Rust everywhere, never JavaScript.
//!
//! # The signed message
//!
//! ```text
//! b"citadel-app-v1\0" || id || b"\0" || version || b"\0" || sha256(manifest bytes) || sha256(wasm)
//! ```
//!
//! `id` is the app's reverse-DNS id and `version` its `MAJOR.MINOR.PATCH`, both in the grammar
//! of `citadel-app-id` (so neither can hold a NUL, and the message is unambiguous). The two
//! digests are 32 raw bytes each: the manifest's exact published bytes and the wasm module's.
//! Binding the id and version means a signature cannot be moved onto another app, or replayed
//! onto an older release of the same one; binding both digests means neither file can change.
//! The domain differs from every other ML-DSA domain this codebase signs under (agent releases,
//! support reads), so no other signature by the same key is an app signature.
//!
//! The signature is deterministic, with an empty context string, published as
//! `app.mldsa.sig`: its 3309 bytes in lowercase hex, one line.
//!
//! # Keys
//!
//! The private key is ML-DSA's 32-byte seed (FIPS 204 `xi`), as 64 hex characters. The public
//! key is the 1952-byte encoded verifying key, as 3904 hex characters: the form a manifest's
//! `publisher.mldsa65_public_key` and an install's pinned key take.

use citadel_app_id::{validate_app_id, AppVersion};
use ml_dsa::signature::{Signer, Verifier};
use ml_dsa::{EncodedSignature, MlDsa65, Seed, Signature, SigningKey};
use sha2::{Digest, Sha256};
use std::fmt;
use zeroize::{Zeroize, Zeroizing};

/// What every signed message starts with, so no other ML-DSA signature by the same key is one.
pub const DOMAIN: &[u8] = b"citadel-app-v1\0";
/// The detached signature's file name beside `manifest.json` and `app.wasm`.
pub const SIGNATURE_FILE_NAME: &str = "app.mldsa.sig";
pub const SEED_LEN: usize = 32;
pub const PUBLIC_KEY_LEN: usize = 1952;
pub const SIGNATURE_LEN: usize = 3309;
/// Hex characters of `sha256(public key)` a fingerprint shows.
pub const FINGERPRINT_HEX_CHARS: usize = 16;

/// Why a signature was not made or not accepted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    MalformedKey(String),
    MalformedSignature(String),
    /// The id, version or a digest cannot be part of a message.
    BadField(String),
    /// Well formed, and not this key's signature over this id, version and these two files.
    Invalid,
}

impl fmt::Display for Refusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MalformedKey(why) => write!(f, "the publisher key is malformed: {why}"),
            Self::MalformedSignature(why) => write!(f, "the ML-DSA signature is malformed: {why}"),
            Self::BadField(why) => write!(f, "{why}"),
            Self::Invalid => write!(
                f,
                "the ML-DSA signature does not verify against the publisher key for this app, version, manifest and wasm"
            ),
        }
    }
}

impl std::error::Error for Refusal {}

/// The two files a signature covers, as their sha256 digests.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ArtifactDigests {
    pub manifest: [u8; 32],
    pub wasm: [u8; 32],
}

impl ArtifactDigests {
    /// The digests of the manifest's exact bytes and the wasm module's.
    pub fn of(manifest: &[u8], wasm: &[u8]) -> Self {
        Self {
            manifest: sha256(manifest),
            wasm: sha256(wasm),
        }
    }
}

/// The bytes signed for release `version` of app `id` whose files have `digests`.
pub fn signed_message(
    id: &str,
    version: &str,
    digests: &ArtifactDigests,
) -> Result<Vec<u8>, Refusal> {
    let mut message = release_message(DOMAIN, id, version)?;
    message.extend_from_slice(&digests.manifest);
    message.extend_from_slice(&digests.wasm);
    Ok(message)
}

/// `domain || id || 0 || version || 0`, the start of every message about one release. The id and
/// version grammars admit no NUL, so the message is unambiguous.
pub(crate) fn release_message(domain: &[u8], id: &str, version: &str) -> Result<Vec<u8>, Refusal> {
    validate_app_id(id).map_err(|why| Refusal::BadField(why.to_string()))?;
    AppVersion::parse(version).map_err(|why| Refusal::BadField(why.to_string()))?;
    let mut message = Vec::with_capacity(domain.len() + id.len() + version.len() + 98);
    message.extend_from_slice(domain);
    message.extend_from_slice(id.as_bytes());
    message.push(0);
    message.extend_from_slice(version.as_bytes());
    message.push(0);
    Ok(message)
}

/// The sha256 of `bytes`.
pub fn sha256(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

/// A 64-character hex digest as bytes.
pub fn sha256_from_hex(text: &str) -> Result<[u8; 32], Refusal> {
    decode_exact::<32>(text.trim())
        .map_err(|why| Refusal::BadField(format!("{text:?} is not a sha256: {why}")))
}

/// A publisher's signing key: ML-DSA-65 expanded from its seed, wiped on drop.
pub struct AppSigningKey(SigningKey<MlDsa65>);

impl AppSigningKey {
    pub fn from_seed(seed: &[u8; SEED_LEN]) -> Self {
        let mut xi = Seed::default();
        xi.copy_from_slice(seed);
        let key = SigningKey::<MlDsa65>::from_seed(&xi);
        xi.as_mut_slice().zeroize();
        Self(key)
    }

    /// The private key file's contents: 64 hex characters, surrounding whitespace ignored.
    pub fn from_seed_hex(text: &str) -> Result<Self, Refusal> {
        let seed = Zeroizing::new(
            decode_exact::<SEED_LEN>(text.trim())
                .map_err(|why| Refusal::MalformedKey(format!("the private key: {why}")))?,
        );
        Ok(Self::from_seed(&seed))
    }

    pub fn public_key_hex(&self) -> String {
        use ml_dsa::signature::Keypair;
        hex::encode(self.0.verifying_key().encode().as_slice())
    }

    /// The `app.mldsa.sig` file's contents (without its newline).
    pub fn sign(
        &self,
        id: &str,
        version: &str,
        digests: &ArtifactDigests,
    ) -> Result<String, Refusal> {
        Ok(self.sign_message(&signed_message(id, version, digests)?))
    }

    /// A deterministic signature over `message`, in hex. Every message this crate signs begins
    /// with its own domain, so a signature made here is valid for one purpose only.
    pub(crate) fn sign_message(&self, message: &[u8]) -> String {
        let signature: Signature<MlDsa65> = self.0.sign(message);
        hex::encode(signature.encode().as_slice())
    }
}

/// Accepts only a valid ML-DSA-65 signature by `public_key` (hex) over
/// `signed_message(id, version, digests)`. `signature` is the `app.mldsa.sig` file's text.
pub fn verify(
    public_key: &str,
    id: &str,
    version: &str,
    digests: &ArtifactDigests,
    signature: &str,
) -> Result<(), Refusal> {
    verify_message(
        public_key,
        &signed_message(id, version, digests)?,
        signature,
    )
}

/// Accepts only a valid ML-DSA-65 signature (hex) by `public_key` (hex) over `message`.
pub(crate) fn verify_message(
    public_key: &str,
    message: &[u8],
    signature: &str,
) -> Result<(), Refusal> {
    let key = parse_public_key(public_key)?;
    let bytes = signature_bytes(signature)?;
    let encoded = EncodedSignature::<MlDsa65>::try_from(&bytes[..])
        .map_err(|_| Refusal::MalformedSignature("not an ML-DSA-65 signature".to_string()))?;
    let signature = Signature::<MlDsa65>::decode(&encoded)
        .ok_or_else(|| Refusal::MalformedSignature("it does not decode".to_string()))?;
    key.verify(message, &signature)
        .map_err(|_| Refusal::Invalid)
}

pub mod authority;
mod keys;
pub mod release;

pub(crate) use keys::{decode_exact, public_key_bytes, signature_bytes};
pub use keys::{fingerprint, parse_public_key};

#[cfg(test)]
mod authority_tests;
#[cfg(test)]
mod fixture_tests;
#[cfg(test)]
mod release_tests;
#[cfg(test)]
mod tests;
