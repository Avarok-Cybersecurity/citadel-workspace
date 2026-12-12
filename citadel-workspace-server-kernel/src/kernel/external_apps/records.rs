//! What pq-oauth stores (contract §2, §3, formats §3). Handles are stored only under the hex
//! SHA3-256 of the whole handle (`citadel_identity::oauth::handle_digest`); no record holds a
//! usable code, token or attempt. Shapes only: the I/O is `transaction::oauth_store`.

use citadel_identity::oauth::{AuthorizeRequest, ReturnTarget};
use citadel_workspace_types::external_apps::{ExternalAppRegistration, ExternalGrant};
use citadel_workspace_types::external_apps_protocol::ExternalAppAuditEntry;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const REGISTRY_KEY: &str = "citadel_workspace.oauth.registry";
pub const AUDIT_KEY: &str = "citadel_workspace.oauth.audit";
pub const EXPIRY_KEY: &str = "citadel_workspace.oauth.expiry";
pub const DEFAULT_SEEDED_KEY: &str = "citadel_workspace.oauth.default_seeded";
/// The audit keeps this many entries, newest last.
pub const AUDIT_CAP: usize = 500;

pub type Registry = BTreeMap<String, ExternalAppRegistration>;
pub type AuditLog = Vec<ExternalAppAuditEntry>;

pub fn grants_key(user_id: &str) -> String {
    format!("citadel_workspace.oauth.grants.{user_id}")
}

pub fn handle_key(digest: &str) -> String {
    format!("citadel_workspace.oauth.h.{digest}")
}

pub fn family_key(family_id: &str) -> String {
    format!("citadel_workspace.oauth.family.{family_id}")
}

/// The authorize request an attempt was opened with, which binds everything after it: the
/// client, its return target and the PKCE challenge (the coordinator's 2026-12-12 rule).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredAuthorize {
    pub client_id: String,
    pub grants: BTreeSet<ExternalGrant>,
    pub code_challenge: String,
    pub nonce: String,
    /// `Some` for web_message.
    pub origin: Option<String>,
    /// `Some` for query.
    pub redirect_uri: Option<String>,
}

impl StoredAuthorize {
    pub fn of(request: &AuthorizeRequest) -> Self {
        let (origin, redirect_uri) = match &request.target {
            ReturnTarget::WebMessage { origin } => (Some(origin.clone()), None),
            ReturnTarget::Query { redirect_uri } => (None, Some(redirect_uri.clone())),
        };
        Self {
            client_id: request.client_id.clone(),
            grants: request.grants.iter().map(|g| (*g).into()).collect(),
            code_challenge: request.code_challenge.clone(),
            nonce: request.nonce.clone(),
            origin,
            redirect_uri,
        }
    }

    /// The origin the answer goes to.
    pub fn return_origin(&self) -> Option<String> {
        self.origin.clone().or_else(|| {
            self.redirect_uri
                .as_deref()
                .and_then(citadel_identity::oauth::origin_of_redirect)
        })
    }
}

/// The connection a ticket is bound to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoundConnection {
    pub cid: u64,
    pub generation: u64,
}

/// What a handle's digest maps to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum HandleRecord {
    Attempt {
        request: StoredAuthorize,
        /// Milliseconds, so "the connection came after" is never a tie within one second.
        created_at_ms: u64,
        expires_at_s: u64,
    },
    Ticket {
        request: StoredAuthorize,
        user_id: String,
        connection: BoundConnection,
        auth_time_s: u64,
        expires_at_s: u64,
    },
    Code {
        client_id: String,
        user_id: String,
        grant_id: String,
        epoch: u64,
        code_challenge: String,
        nonce: String,
        auth_time_s: u64,
        expires_at_s: u64,
        failures: u32,
    },
    Access {
        client_id: String,
        user_id: String,
        grant_id: String,
        epoch: u64,
        expires_at_s: u64,
    },
    /// A family's current refresh token, until the family's absolute limit.
    Refresh {
        family_id: String,
        expires_at_s: u64,
    },
    /// A refresh token already rotated away: presenting it again kills its family.
    Rotated {
        family_id: String,
        expires_at_s: u64,
    },
    /// A client assertion's `jti`, refused if seen again while it could still verify.
    SeenJti { expires_at_s: u64 },
}

impl HandleRecord {
    /// When the record may be purged. A refresh token may lapse sooner, by its family's idle limit.
    pub fn expires_at_s(&self) -> Option<u64> {
        match self {
            Self::Attempt { expires_at_s, .. }
            | Self::Ticket { expires_at_s, .. }
            | Self::Code { expires_at_s, .. }
            | Self::Access { expires_at_s, .. }
            | Self::Refresh { expires_at_s, .. }
            | Self::Rotated { expires_at_s, .. }
            | Self::SeenJti { expires_at_s } => Some(*expires_at_s),
        }
    }
}

/// One app a member allowed: what they consented to, never wider (formats §1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GrantRecord {
    pub grant_id: String,
    pub client_id: String,
    pub consented: BTreeSet<ExternalGrant>,
    pub consented_at_s: u64,
    pub consent_origin: String,
    pub auth_time_s: u64,
    pub last_used_at_s: Option<u64>,
    /// Every token carries the epoch it was issued in; revoking through a refresh token moves it,
    /// so all of the grant's tokens die at once while the consent stands.
    pub epoch: u64,
}

/// A refresh token's family (contract §3): the current token, the app's PQ-DPoP key and the
/// proofs' `jti`s seen within twice the skew window. Rotated tokens are `HandleRecord::Rotated`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RefreshFamily {
    pub family_id: String,
    pub client_id: String,
    pub user_id: String,
    pub grant_id: String,
    pub epoch: u64,
    pub current_digest: String,
    pub dpop_pk: String,
    pub created_at_s: u64,
    pub last_used_at_s: u64,
    /// `(hex jti, iat)`.
    pub seen_jtis: Vec<(String, u64)>,
}

/// `(expires_at_s, digest)` of every expiring handle, for the purge.
pub type ExpiryIndex = Vec<(u64, String)>;
