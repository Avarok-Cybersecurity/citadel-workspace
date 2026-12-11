//! Whether a release may be installed: the one check the kernel, the page and the agent all run.
//!
//! In this order, and the first failure refuses the install:
//! 1. the Registry Authority's countersignature, against the pinned authority key;
//! 2. the author's signature, against the author key the authority's verified list records for
//!    this app id (the release must name that same key);
//! 3. the SHA-256 of every downloaded artefact, against the digest the manifest lists for it.
//!
//! The caller verifies the list itself first (`authority::verify_list`) and passes the key it
//! records for the id; this crate does not parse manifests or lists, so the digests come from the
//! caller's parsed manifest. The author signature covers the manifest's exact bytes, so a digest
//! the caller read from those bytes cannot have been changed without failing step 2.

use crate::authority::{verify_countersignature, AuthoredRelease};
use crate::{public_key_bytes, sha256, verify, ArtifactDigests, Refusal};
use std::fmt;

/// One file of a release: the digest its manifest lists and the bytes that were downloaded.
#[derive(Debug, Clone, Copy)]
pub struct Artefact<'a> {
    /// The manifest's path or name for it, for the refusal's message.
    pub name: &'a str,
    pub sha256: [u8; 32],
    pub bytes: &'a [u8],
}

/// A release as fetched from the registry.
#[derive(Debug, Clone, Copy)]
pub struct FetchedRelease<'a> {
    /// The author key is the manifest's `publisher.mldsa65_public_key`.
    pub authored: AuthoredRelease<'a>,
    pub countersignature: Option<&'a str>,
    /// The entry module's digest, as the manifest's `artifact.sha256` lists it.
    pub entry_sha256: [u8; 32],
    /// Every file the manifest lists, the entry module among them.
    pub artefacts: &'a [Artefact<'a>],
}

/// Why a release was refused, by the step that refused it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReleaseRefusal {
    /// Step 1: the registry did not countersign it.
    NoCountersignature,
    /// Step 1: the countersignature is not the authority's over this manifest, author and key.
    Countersignature(Refusal),
    /// Step 2: the authority's list records no author for this app id.
    NoRecordedAuthor,
    /// Step 2: the release names an author key other than the one recorded for this app id.
    AuthorNotRecordedForApp,
    /// Step 2: the author signature is not the recorded key's over this manifest and module.
    AuthorSignature(Refusal),
    /// Step 3: the entry module the author signed is not among the listed artefacts.
    EntryNotListed,
    /// Step 3: a downloaded file's digest differs from the manifest's.
    ArtefactDigest { name: String },
}

impl fmt::Display for ReleaseRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoCountersignature => {
                write!(f, "the registry has not countersigned this release")
            }
            Self::Countersignature(why) => write!(f, "the registry countersignature: {why}"),
            Self::NoRecordedAuthor => write!(f, "the registry records no author for this app"),
            Self::AuthorNotRecordedForApp => {
                write!(f, "this release is signed by an author key the registry does not record for this app")
            }
            Self::AuthorSignature(why) => write!(f, "the author signature: {why}"),
            Self::EntryNotListed => write!(
                f,
                "the signed entry module is not among the release's files"
            ),
            Self::ArtefactDigest { name } => {
                write!(f, "{name} does not match the digest its manifest lists")
            }
        }
    }
}

impl std::error::Error for ReleaseRefusal {}

/// Accepts `release` only if all three steps pass, in order.
pub fn verify_release(
    authority_key: &str,
    recorded_author_key: Option<&str>,
    release: &FetchedRelease<'_>,
) -> Result<(), ReleaseRefusal> {
    verify_signed_release(
        authority_key,
        recorded_author_key,
        &release.authored,
        release.countersignature,
        release.entry_sha256,
    )?;
    verify_artefacts(release.entry_sha256, release.artefacts)
}

/// Steps 1 and 2 alone: what the kernel checks at install, before any file is downloaded.
/// `entry_sha256` is the manifest's `artifact.sha256`.
pub fn verify_signed_release(
    authority_key: &str,
    recorded_author_key: Option<&str>,
    authored: &AuthoredRelease<'_>,
    countersignature: Option<&str>,
    entry_sha256: [u8; 32],
) -> Result<(), ReleaseRefusal> {
    let countersignature = countersignature.ok_or(ReleaseRefusal::NoCountersignature)?;
    verify_countersignature(authority_key, authored, countersignature)
        .map_err(ReleaseRefusal::Countersignature)?;

    let recorded = recorded_author_key.ok_or(ReleaseRefusal::NoRecordedAuthor)?;
    let same_key = public_key_bytes(recorded).map_err(ReleaseRefusal::AuthorSignature)?
        == public_key_bytes(authored.author_key).map_err(ReleaseRefusal::AuthorSignature)?;
    if !same_key {
        return Err(ReleaseRefusal::AuthorNotRecordedForApp);
    }
    let digests = ArtifactDigests {
        manifest: sha256(authored.manifest),
        wasm: entry_sha256,
    };
    verify(
        recorded,
        authored.id,
        authored.version,
        &digests,
        authored.author_signature,
    )
    .map_err(ReleaseRefusal::AuthorSignature)
}

/// Step 3 alone: what the page and the agent check once the files are downloaded, after steps 1
/// and 2 accepted the manifest that lists them.
pub fn verify_artefacts(
    entry_sha256: [u8; 32],
    artefacts: &[Artefact<'_>],
) -> Result<(), ReleaseRefusal> {
    if !artefacts
        .iter()
        .any(|artefact| artefact.sha256 == entry_sha256)
    {
        return Err(ReleaseRefusal::EntryNotListed);
    }
    match artefacts
        .iter()
        .find(|artefact| sha256(artefact.bytes) != artefact.sha256)
    {
        Some(artefact) => Err(ReleaseRefusal::ArtefactDigest {
            name: artefact.name.to_string(),
        }),
        None => Ok(()),
    }
}
