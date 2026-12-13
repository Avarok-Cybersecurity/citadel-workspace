//! pq-oauth's registrations, grants and the subset rule's inputs (`docs/contracts/pq-oauth/`).
//! The formats live in `citadel_identity::oauth`; these are the workspace's records and the
//! requests members send over their session.

use crate::structs::Permission;
use citadel_identity::oauth::Grant;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use ts_rs::TS;

/// The grant enum as the UI sees it. Conversion-locked to `citadel_identity::oauth::Grant`: both
/// `From` impls match exhaustively, so a grant added there stops this crate compiling until it is
/// added here, and `grants_mirror_the_identity_crate` checks the wire ids agree.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum ExternalGrant {
    #[serde(rename = "profile")]
    Profile,
    #[serde(rename = "profile.picture")]
    ProfilePicture,
    #[serde(rename = "workspace")]
    Workspace,
    #[serde(rename = "renew")]
    Renew,
    #[serde(rename = "identity")]
    Identity,
    #[serde(rename = "members.read")]
    MembersRead,
    #[serde(rename = "tree.read")]
    TreeRead,
}

impl From<Grant> for ExternalGrant {
    fn from(grant: Grant) -> Self {
        match grant {
            Grant::Profile => Self::Profile,
            Grant::ProfilePicture => Self::ProfilePicture,
            Grant::Workspace => Self::Workspace,
            Grant::Renew => Self::Renew,
            Grant::Identity => Self::Identity,
            Grant::MembersRead => Self::MembersRead,
            Grant::TreeRead => Self::TreeRead,
        }
    }
}

impl From<ExternalGrant> for Grant {
    fn from(grant: ExternalGrant) -> Self {
        match grant {
            ExternalGrant::Profile => Self::Profile,
            ExternalGrant::ProfilePicture => Self::ProfilePicture,
            ExternalGrant::Workspace => Self::Workspace,
            ExternalGrant::Renew => Self::Renew,
            ExternalGrant::Identity => Self::Identity,
            ExternalGrant::MembersRead => Self::MembersRead,
            ExternalGrant::TreeRead => Self::TreeRead,
        }
    }
}

/// The workspace permissions a grant needs, at consent and at every use (formats §1). Every grant
/// needs `UseExternalApps`; `renew` and `identity` need more than a permission, which the kernel
/// checks beside this.
pub fn grant_requirements(grant: ExternalGrant) -> &'static [Permission] {
    use Permission::{UseExternalApps, ViewContent, ViewMembers};
    match grant {
        ExternalGrant::Profile
        | ExternalGrant::ProfilePicture
        | ExternalGrant::Workspace
        | ExternalGrant::Renew
        | ExternalGrant::Identity => &[UseExternalApps],
        ExternalGrant::MembersRead => &[UseExternalApps, ViewMembers],
        ExternalGrant::TreeRead => &[UseExternalApps, ViewContent],
    }
}

/// Public, or a backend that proves itself with an ML-DSA-65 client assertion (formats §5).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum ExternalAppKind {
    Public,
    Confidential { ml_dsa65_pk: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum ExternalAppStatus {
    Active,
    Disabled {
        by: String,
        #[ts(type = "number")]
        at_s: u64,
        reason: String,
    },
}

/// What an admin sends to register or edit an app. Every field is required (no defaults).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ExternalAppDraft {
    pub name: String,
    pub description: String,
    pub homepage: String,
    /// WebP, base64, within the avatar's limits; `None` for no icon.
    pub icon_webp_base64: Option<String>,
    pub allowed_origins: Vec<String>,
    pub redirect_uris: Vec<String>,
    pub max_grants: BTreeSet<ExternalGrant>,
    pub kind: ExternalAppKind,
    pub refresh_allowed: bool,
}

/// One registered app (contract §7).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExternalAppRegistration {
    pub client_id: String,
    pub draft: ExternalAppDraft,
    pub status: ExternalAppStatus,
    pub created_by: String,
    #[ts(type = "number")]
    pub created_at_s: u64,
    pub updated_by: String,
    #[ts(type = "number")]
    pub updated_at_s: u64,
}

impl ExternalAppRegistration {
    pub fn is_active(&self) -> bool {
        self.status == ExternalAppStatus::Active
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_identity::oauth::ALL_GRANTS;

    #[test]
    fn grants_mirror_the_identity_crate() {
        for grant in ALL_GRANTS {
            let mirrored = ExternalGrant::from(grant);
            assert_eq!(Grant::from(mirrored), grant);
            let wire = serde_json::to_string(&mirrored).unwrap();
            assert_eq!(wire, serde_json::to_string(&grant).unwrap());
        }
    }

    #[test]
    fn every_grant_needs_use_external_apps() {
        for grant in ALL_GRANTS {
            assert!(grant_requirements(grant.into()).contains(&Permission::UseExternalApps));
        }
    }

    #[test]
    fn a_draft_has_no_silent_defaults() {
        assert!(serde_json::from_str::<ExternalAppDraft>(r#"{"name":"x"}"#).is_err());
    }
}
