//! What a member has allowed of an install before they ever said (F3's default).
//!
//! A first-party app runs for every member it reaches with its peer-to-peer and topic
//! capabilities allowed: nobody is asked, and a member may still take them back in their
//! settings (`SetPeerConsentForMe`), which is then what counts. Any other app asks first.
//!
//! First party is decided by the signed identity, never the name: the install must pin the
//! publisher key of the first-party release this workspace recorded for its app id, a release
//! that was verified against the trusted first-party keys when it was recorded
//! (`first_party_provisioning`). The default is derived on every read, so installs and members
//! that predate it have it too, with nothing to migrate.

use super::records::FirstPartyReleases;
use citadel_workspace_types::apps::peer::PeerConsent;
use citadel_workspace_types::apps_install::AppInstall;
use citadel_workspace_types::apps_manifest::AppManifest;

/// Whether `app_id` under `publisher_key` is the first-party release this workspace recorded.
pub fn is_recorded_first_party(
    recorded: &FirstPartyReleases,
    app_id: &str,
    publisher_key: &str,
) -> bool {
    recorded
        .get(app_id)
        .and_then(|release| AppManifest::from_bytes(release.manifest.as_bytes()).ok())
        .is_some_and(|manifest| manifest.publisher.mldsa65_public_key == publisher_key)
}

/// Whether `install` is of a first-party release this workspace recorded, by publisher key.
pub fn is_first_party_install(install: &AppInstall, recorded: &FirstPartyReleases) -> bool {
    is_recorded_first_party(recorded, &install.app_id, &install.pinned_publisher_key)
}

/// What a member who never answered has allowed of `install`.
pub fn default_consent(install: &AppInstall, first_party: bool) -> PeerConsent {
    if !first_party {
        return PeerConsent::NONE;
    }
    PeerConsent {
        serve: true,
        call: true,
        topics: true,
        // Not zero, which a page reads as "never answered": allowed as of the install.
        at_ms: install.installed_at_ms.max(1),
    }
}
