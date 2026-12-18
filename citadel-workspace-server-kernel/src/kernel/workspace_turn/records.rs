//! A workspace TURN server as storage holds it: the draft's metadata and its credentials sealed
//! (`seal`). The plaintext credentials exist only while a request is being answered.

use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnCredentialKind, WorkspaceTurnCredentials, WorkspaceTurnPriority,
    WorkspaceTurnServer, WorkspaceTurnServerDraft,
};
use serde::{Deserialize, Serialize};

/// The one key the list is stored under.
pub const SERVERS_KEY: &str = "workspace_turn/servers/v1";

#[derive(Clone, Serialize, Deserialize)]
pub struct StoredTurnServer {
    pub id: String,
    pub label: String,
    pub urls: Vec<String>,
    /// The admin's region, or `None` when not given.
    pub region: Option<String>,
    /// The admin's country (ISO 3166-1 alpha-2), or `None` when not given. A record stored before
    /// countries existed has no such key and reads as `None`.
    #[serde(default)]
    pub country: Option<String>,
    pub priority: WorkspaceTurnPriority,
    pub enabled: bool,
    pub credential_kind: WorkspaceTurnCredentialKind,
    pub credential_lifetime_secs: Option<u32>,
    /// `seal`ed JSON of `WorkspaceTurnCredentials`, bound to `id`.
    pub sealed_credentials: Vec<u8>,
    pub rotate_advised: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct StoredTurnServers {
    pub servers: Vec<StoredTurnServer>,
}

impl StoredTurnServer {
    /// The list's view: everything but the credentials.
    pub fn summary(&self) -> WorkspaceTurnServer {
        WorkspaceTurnServer {
            id: self.id.clone(),
            label: self.label.clone(),
            urls: self.urls.clone(),
            region: self.region.clone(),
            country: self.country.clone(),
            priority: self.priority,
            enabled: self.enabled,
            credential_kind: self.credential_kind,
            credential_lifetime_secs: self.credential_lifetime_secs,
            has_credentials: !self.sealed_credentials.is_empty(),
            rotate_advised: self.rotate_advised,
        }
    }

    /// The draft's metadata onto this record; credentials are the caller's business.
    pub fn apply(&mut self, draft: &WorkspaceTurnServerDraft) {
        self.label = draft.label.clone();
        self.urls = draft.urls.clone();
        self.region = draft.region.clone();
        self.country = draft.country.clone();
        self.priority = draft.priority;
        self.enabled = draft.enabled;
        self.credential_lifetime_secs = draft.credential_lifetime_secs;
    }

    /// New credentials replace the old, and answer any advice to rotate.
    pub fn set_credentials(&mut self, credentials: &WorkspaceTurnCredentials, sealed: Vec<u8>) {
        self.credential_kind = credentials.kind();
        self.sealed_credentials = sealed;
        self.rotate_advised = false;
    }
}
