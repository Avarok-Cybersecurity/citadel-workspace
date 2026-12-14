//! pq-oauth requests a member sends over their session, and the answers (contract §2.3, §7).
//! The app-facing half is HTTP and lives in the kernel; nothing here reaches an outside app.

use crate::external_apps::{ExternalAppDraft, ExternalAppRegistration, ExternalGrant};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum ExternalAppsRequest {
    // The pop-up, on its own freshly signed-in connection.
    /// Consumes the attempt and binds a consent ticket to this connection.
    Describe {
        attempt: String,
    },
    /// Approves the switched-on subset of what the attempt asked for.
    Authorize {
        ticket: String,
        grants: BTreeSet<ExternalGrant>,
    },
    Deny {
        ticket: String,
    },

    // Any member: their own connected apps.
    ListMyGrants,
    RevokeMyGrant {
        grant_id: String,
    },

    // `ManageExternalApps`.
    List,
    Register {
        draft: Box<ExternalAppDraft>,
    },
    Update {
        client_id: String,
        draft: Box<ExternalAppDraft>,
    },
    SetDisabled {
        client_id: String,
        disabled: bool,
        reason: String,
    },
    Delete {
        client_id: String,
    },
    Audit,
    /// D11: an admin may revoke one member's grant of one app.
    RevokeMemberGrant {
        user_id: String,
        client_id: String,
    },
}

/// What the consent screen shows for one requested grant.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum GrantOfferState {
    Available,
    /// The member does not hold what it needs in the workspace.
    NotHeld,
    /// Beyond the app's registered maximum.
    NotAllowed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GrantOffer {
    pub grant: ExternalGrant,
    pub state: GrantOfferState,
}

/// What the pop-up shows about the app and the workspace.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConsentView {
    pub ticket: String,
    pub client_id: String,
    pub app_name: String,
    pub app_description: String,
    pub app_homepage: String,
    pub app_icon_webp_base64: Option<String>,
    pub registered_by: String,
    #[ts(type = "number")]
    pub registered_at_s: u64,
    /// The origin the answer goes to: the opener's (verified by the pop-up's handshake) or the
    /// registered redirect's.
    pub return_origin: String,
    /// `Some` for `response_mode=query`.
    pub redirect_uri: Option<String>,
    pub grants: Vec<GrantOffer>,
    pub workspace_name: String,
    pub issuer: String,
    pub key_fingerprint: String,
    pub signed_in_as: String,
    pub signed_in_name: String,
}

/// One grant the member made, as their Connected apps list shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConnectedApp {
    pub grant_id: String,
    pub client_id: String,
    pub app_name: String,
    pub consented: BTreeSet<ExternalGrant>,
    /// Consented but not effective now (a role change, the app's cap, the app disabled).
    pub suspended: BTreeSet<ExternalGrant>,
    pub consent_origin: String,
    #[ts(type = "number")]
    pub consented_at_s: u64,
    #[ts(type = "number | null")]
    pub last_used_at_s: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum ExternalAppAuditEvent {
    Registered {
        by: String,
    },
    Updated {
        by: String,
    },
    Disabled {
        by: String,
        disabled: bool,
    },
    Deleted {
        by: String,
    },
    Consented {
        user: String,
        grants: BTreeSet<ExternalGrant>,
        origin: String,
    },
    Denied {
        user: String,
    },
    CodeRedeemed {
        user: String,
    },
    Revoked {
        user: String,
        by: String,
    },
    RefreshReuse {
        user: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExternalAppAuditEntry {
    #[ts(type = "number")]
    pub at_s: u64,
    pub client_id: String,
    pub event: ExternalAppAuditEvent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum ExternalAppsResponse {
    Described {
        view: Box<ConsentView>,
    },
    /// The pop-up posts or redirects `code`, `state` (its own) and `iss`.
    Authorized {
        code: String,
        iss: String,
    },
    Denied,
    MyGrants {
        grants: Vec<ConnectedApp>,
    },
    Apps {
        apps: Vec<ExternalAppRegistration>,
    },
    Registered {
        app: Box<ExternalAppRegistration>,
    },
    Updated {
        app: Box<ExternalAppRegistration>,
    },
    Deleted,
    Revoked,
    AuditLog {
        entries: Vec<ExternalAppAuditEntry>,
    },
    /// A closed reason code (contract §8) and a sentence for the person.
    Refused {
        reason: String,
        detail: String,
    },
}
