//! Which newer versions the server takes by itself, and which it offers: a patch (x.y.Z) that
//! asks for nothing more is taken, unless the install is set to ask first or someone went back
//! from that version. Whether an update needs consent is `update::decide_update`'s. Pure.

use super::update::{decide_update, require_newer, UpdateOutcome};
use citadel_app_id::AppVersion;
use citadel_workspace_types::app_grant::AppGrant;
use citadel_workspace_types::app_needs::needs_of;
use citadel_workspace_types::app_updates::{OfferReason, UpdateMode, UpdateOffer};
use citadel_workspace_types::apps_install::{AppInstall, ConsentReason, InstallState};
use citadel_workspace_types::apps_manifest::AppManifest;
use citadel_workspace_types::apps_registry::RegistryList;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// What people said about one install's updates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateSettings {
    pub mode: UpdateMode,
    /// The version someone last went back from: never taken by itself again.
    pub went_back_from: Option<String>,
    pub told: Option<Told>,
}

/// Who was told of `version`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Told {
    pub version: String,
    pub usernames: BTreeSet<String>,
}

impl UpdateSettings {
    /// An install nobody said anything about: patches are taken.
    pub fn untouched() -> Self {
        Self {
            mode: UpdateMode::Automatic,
            went_back_from: None,
            told: None,
        }
    }

    pub fn tell(&mut self, version: &str, username: &str) {
        let told = self.told.take().filter(|told| told.version == version);
        let mut told = told.unwrap_or_else(|| Told {
            version: version.to_string(),
            usernames: BTreeSet::new(),
        });
        told.usernames.insert(username.to_string());
        self.told = Some(told);
    }

    fn was_told(&self, version: &str, username: &str) -> bool {
        self.told
            .as_ref()
            .is_some_and(|told| told.version == version && told.usernames.contains(username))
    }

    /// `reason` to update to `version`, as `username` is offered it.
    pub fn offer(
        &self,
        version: &str,
        why: OfferReason,
        adds: BTreeSet<AppGrant>,
        username: &str,
    ) -> UpdateOffer {
        let quiet = matches!(why, OfferReason::WentBack | OfferReason::NotYetTaken);
        UpdateOffer {
            version: version.to_string(),
            why,
            adds,
            tell: !quiet && !self.was_told(version, username),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Plan {
    /// Not newer, withdrawn, not for this install, or the install is suspended.
    Nothing,
    Take,
    Offer {
        why: OfferReason,
        adds: BTreeSet<AppGrant>,
    },
}

/// What `candidate` asks for that `running` does not: a grant it did not ask for at all, or one
/// it could do without and now cannot. None if either does not read.
fn added(running: &AppManifest, candidate: &AppManifest) -> Option<BTreeSet<AppGrant>> {
    let (had, asks) = (needs_of(running).ok()?, needs_of(candidate).ok()?);
    let all: BTreeSet<&AppGrant> = had.all().collect();
    let new = asks.all().filter(|grant| !all.contains(grant));
    let harder = asks.required.difference(&had.required);
    Some(new.chain(harder).cloned().collect())
}

/// Whether the App Registry withdrew `version`. `list` is absent when it was not read, which
/// withdraws nothing.
fn withdrawn(list: Option<&RegistryList>, app_id: &str, version: &str) -> bool {
    list.and_then(|list| list.app(app_id))
        .is_some_and(|app| app.is_yanked(version))
}

/// What to do about `candidate` for `install`, which runs `running`.
pub fn plan(
    install: &AppInstall,
    running: Option<&AppManifest>,
    candidate: &AppManifest,
    settings: &UpdateSettings,
    list: Option<&RegistryList>,
) -> Plan {
    let suspended = matches!(install.state, InstallState::Suspended { .. });
    if suspended
        || require_newer(install, candidate).is_err()
        || withdrawn(list, &candidate.id, &candidate.version)
        || !candidate.scopes.contains(&install.scope.kind())
    {
        return Plan::Nothing;
    }
    let (Ok(from), Ok(to)) = (
        AppVersion::parse(&install.version),
        AppVersion::parse(&candidate.version),
    ) else {
        return Plan::Nothing;
    };
    let adds = running.and_then(|running| added(running, candidate));
    let consent = match decide_update(install, running, candidate) {
        UpdateOutcome::NeedsConsent(reason) => Some(reason),
        UpdateOutcome::Apply { .. } => None,
    };
    let why = if consent == Some(ConsentReason::PublisherKeyChanged) {
        OfferReason::OtherSigner
    } else if consent.is_some() || adds.as_ref().is_none_or(|adds| !adds.is_empty()) {
        OfferReason::AsksForMore
    } else if to.major != from.major {
        OfferReason::Major
    } else if to.minor != from.minor {
        OfferReason::Minor
    } else if settings.went_back_from.as_deref() == Some(candidate.version.as_str()) {
        OfferReason::WentBack
    } else if settings.mode == UpdateMode::AskFirst {
        OfferReason::AskFirst
    } else {
        return Plan::Take;
    };
    Plan::Offer {
        why,
        adds: adds.unwrap_or_default(),
    }
}
