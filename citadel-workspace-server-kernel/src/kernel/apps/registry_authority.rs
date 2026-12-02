//! The Registry Authority's public key, pinned in the kernel (decision D3,
//! docs/plans/citadel-apps-encapsulation-3-registry.md §3.2), and the check a registry release
//! passes before it is installed.
//!
//! The key is the committed file `registry-authority.pub`: 3904 lowercase hex characters, or the
//! placeholder `UNSET` until the key has been made (`.github/workflows/registry-authority-key.yml`).
//! While it is `UNSET`, build.rs refuses any deploy build (`CITADEL_DEPLOY` set), so nothing ships
//! without a pinned key, and this kernel refuses every countersigned offer.

use super::install::verify_listing_with;
use citadel_app_signature::authority::AuthoredRelease;
use citadel_app_signature::release::verify_signed_release;
use citadel_app_signature::{sha256, sha256_from_hex};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_manifest::AppManifest;
use citadel_workspace_types::apps_registry::{accept_list, SignedList};

/// What `registry-authority.pub` holds before the key exists.
pub const UNSET: &str = "UNSET";

const PINNED: &str = include_str!("../../../registry-authority.pub");

/// The pinned authority key, or `None` while the file still holds the placeholder.
pub fn registry_authority_key() -> Option<&'static str> {
    pinned_key(PINNED)
}

/// `text` as a pinned key: `None` for the placeholder.
pub fn pinned_key(text: &str) -> Option<&str> {
    let key = text.trim();
    (key != UNSET).then_some(key)
}

/// A release offered from the registry, as the page received it.
pub struct RegistryOffer<'a> {
    pub manifest_bytes: &'a [u8],
    pub author_signature: &'a str,
    pub countersignature: &'a str,
    pub list: &'a SignedList,
}

/// The manifest of `offer` and the `list_version` of the list it was verified with, verified in the order D3 fixes: the authority's signatures (on the
/// list, then on the release), then the author's against the key the list records for the app id,
/// then every rule a signed listing passes (`verify_listing_with`). The artefact digests are
/// checked where the files are read: `obtain_artifact` here, the page and the agent before they
/// instantiate. A release the list does not name, or names as yanked, is unavailable.
pub fn verify_registry_offer(
    authority_key: Option<&str>,
    offer: &RegistryOffer<'_>,
    trusted_first_party: &[&str],
) -> Result<(AppManifest, u64), AppsRefusal> {
    let authority_key = authority_key.ok_or(AppsRefusal::Unavailable)?;
    let list =
        accept_list(authority_key, offer.list, None).map_err(|_| AppsRefusal::BadSignature)?;
    let manifest = AppManifest::from_bytes(offer.manifest_bytes)
        .map_err(|why| AppsRefusal::InvalidManifest(why.to_string()))?;
    let authored = AuthoredRelease {
        id: &manifest.id,
        version: &manifest.version,
        manifest: offer.manifest_bytes,
        author_key: &manifest.publisher.mldsa65_public_key,
        author_signature: offer.author_signature,
    };
    let entry =
        sha256_from_hex(&manifest.artifact.sha256).map_err(|_| AppsRefusal::BadSignature)?;
    verify_signed_release(
        authority_key,
        list.author_key_for(&manifest.id),
        &authored,
        Some(offer.countersignature),
        entry,
    )
    .map_err(|_| AppsRefusal::BadSignature)?;
    let app = list.app(&manifest.id).ok_or(AppsRefusal::Unavailable)?;
    let digest = hex::encode(sha256(offer.manifest_bytes));
    let listed = app
        .listed(&manifest.version)
        .is_some_and(|v| v.manifest_sha256 == digest);
    if !listed || app.is_yanked(&manifest.version) {
        return Err(AppsRefusal::Unavailable);
    }
    let manifest = verify_listing_with(
        offer.manifest_bytes,
        offer.author_signature,
        trusted_first_party,
    )?;
    Ok((manifest, list.list_version))
}
