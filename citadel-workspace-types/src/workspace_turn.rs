//! Workspace settings → Network: TURN servers a workspace's admins run themselves, offered to
//! members beside Citadel's hosted relays.
//!
//! Managing them needs `Permission::ManageNetwork`, checked by the server kernel. Credentials are
//! write-only: a draft carries them in, the server stores them sealed, and no answer to any
//! client carries them back out — the list says only `has_credentials`. Members' agents receive
//! usable credentials with `MemberRelays`, which the agent consumes itself and never hands to a
//! window: for a shared secret (the TURN REST scheme coturn implements) a short-lived pair the
//! server derives per member and per request, so the secret never leaves the server; for a
//! static pair, the pair itself, held in the agent's memory.

use crate::ice::IceServer;
use crate::web_transport_route::WebTransportRoute;
pub use crate::workspace_turn_answers::{WorkspaceTurnLimits, WorkspaceTurnRefusal};
use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// The most characters a label may have.
pub const MAX_TURN_LABEL_CHARS: usize = 40;
/// The most characters a region may have.
pub const MAX_TURN_REGION_CHARS: usize = 40;
/// The most URLs one server may list.
pub const MAX_TURN_URLS: usize = 8;
/// The most servers one workspace may have.
pub const MAX_WORKSPACE_TURN_SERVERS: usize = 16;
/// The shortest and longest lifetime of a derived (TURN REST) credential, in seconds.
pub const MIN_TURN_REST_LIFETIME_SECS: u32 = 60;
pub const MAX_TURN_REST_LIFETIME_SECS: u32 = 86_400;
/// Bounds on what an admin types in, in characters.
pub const MIN_TURN_SHARED_SECRET_CHARS: usize = 16;
pub const MAX_TURN_SHARED_SECRET_CHARS: usize = 512;
pub const MIN_TURN_PASSWORD_CHARS: usize = 8;
pub const MAX_TURN_PASSWORD_CHARS: usize = 256;
pub const MAX_TURN_USERNAME_CHARS: usize = 256;

/// The relay rank (`IceServer::priority`, lower preferred) of a server set before Citadel's
/// relays, or to be the only ones: the rank of Citadel's own VPS relays
/// (deploy/turn/inventory.json), so the agent's ranked race puts it in the OwnedRelay tier.
pub const TURN_PRIORITY_BEFORE_CITADEL: u8 = 0;
/// The relay rank of a server set after Citadel's relays: behind Cloudflare's 10, so it never
/// joins the preferred tier and is raced only after the head start, as a fallback.
pub const TURN_PRIORITY_AFTER_CITADEL: u8 = 20;

/// Where a workspace's server ranks against Citadel's relays.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WorkspaceTurnPriority {
    /// Raced with Citadel's own relays, ahead of Cloudflare's.
    BeforeCitadel,
    /// Raced after Citadel's relays, as an extra fallback.
    AfterCitadel,
    /// Citadel's TURN relays are not used at all. The workspace server's own relay, the last
    /// resort, still is: without it two members behind strict NATs could not reach each other.
    OnlyOurs,
}

impl WorkspaceTurnPriority {
    /// The rank a member's agent races this server at.
    pub fn relay_rank(self) -> u8 {
        match self {
            Self::BeforeCitadel | Self::OnlyOurs => TURN_PRIORITY_BEFORE_CITADEL,
            Self::AfterCitadel => TURN_PRIORITY_AFTER_CITADEL,
        }
    }
}

/// Which kind of credential a server holds, as the list shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WorkspaceTurnCredentialKind {
    /// TURN REST: members get `expiry:member-id` and an HMAC of it, minted per request.
    SharedSecret,
    /// A fixed username and password, sent to members' agents.
    Static,
}

/// Credentials as an admin enters them. Write-only: never in any answer, never printed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WorkspaceTurnCredentials {
    SharedSecret {
        #[debug(with = crate::secret_debug_fmt)]
        secret: String,
    },
    Static {
        username: String,
        #[debug(with = crate::secret_debug_fmt)]
        password: String,
    },
}

impl WorkspaceTurnCredentials {
    pub fn kind(&self) -> WorkspaceTurnCredentialKind {
        match self {
            Self::SharedSecret { .. } => WorkspaceTurnCredentialKind::SharedSecret,
            Self::Static { .. } => WorkspaceTurnCredentialKind::Static,
        }
    }
}

/// A server as an admin adds or edits it. `credentials` is required to add; to edit, `None`
/// keeps the stored ones. `credential_lifetime_secs` is required for a shared secret and refused
/// for a static pair.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WorkspaceTurnServerDraft {
    pub label: String,
    pub urls: Vec<String>,
    /// Where the server is, as the admin names it; `None` when not given, and then members are
    /// shown no region for it (never a guess).
    pub region: Option<String>,
    /// The country the server is in, ISO 3166-1 alpha-2 ("DE"), as the admin chooses it; `None`
    /// when not given, and then members are shown no flag for it (never a guess).
    pub country: Option<String>,
    pub priority: WorkspaceTurnPriority,
    pub enabled: bool,
    pub credential_lifetime_secs: Option<u32>,
    pub credentials: Option<WorkspaceTurnCredentials>,
}

/// A server as the list shows it: everything but its credentials.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WorkspaceTurnServer {
    pub id: String,
    pub label: String,
    pub urls: Vec<String>,
    /// Where the server is, as the admin names it; `None` when not given, and then members are
    /// shown no region for it (never a guess).
    pub region: Option<String>,
    /// The country the server is in, ISO 3166-1 alpha-2 ("DE"), as the admin chooses it; `None`
    /// when not given, and then members are shown no flag for it (never a guess).
    pub country: Option<String>,
    pub priority: WorkspaceTurnPriority,
    pub enabled: bool,
    pub credential_kind: WorkspaceTurnCredentialKind,
    pub credential_lifetime_secs: Option<u32>,
    pub has_credentials: bool,
    /// A member was removed while this server held a static pair, which that member's agent
    /// may still hold: rotate the pair on the TURN server and enter the new one. Cleared when
    /// new credentials are saved.
    pub rotate_advised: bool,
}

/// What a member's agent races, valid until `expires_at` (unix seconds).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WorkspaceRelayGrant {
    pub ice_servers: Vec<IceServer>,
    #[ts(type = "bigint")]
    pub expires_at: u64,
    /// Some enabled server is `OnlyOurs`: the agent drops Citadel's TURN relays.
    pub only_ours: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WorkspaceTurnRequest {
    /// `ManageNetwork`: answered with `Servers`.
    List,
    /// `ManageNetwork`: answered with `Servers`.
    Add { server: WorkspaceTurnServerDraft },
    /// `ManageNetwork`: answered with `Servers`.
    Update {
        id: String,
        server: WorkspaceTurnServerDraft,
    },
    /// `ManageNetwork`: answered with `Servers`.
    Delete { id: String },
    /// Asked by a member's agent, never a window: answered with `Relays`, which the agent
    /// consumes. `tag` pairs the answer with the question.
    MemberRelays {
        #[ts(type = "bigint")]
        tag: u64,
    },
    /// Asked by an admin's agent for "Test connection": `ManageNetwork`, answered with `Relays`
    /// holding the one server, enabled or not.
    TestRelay {
        id: String,
        #[ts(type = "bigint")]
        tag: u64,
    },
    /// Asked by a member's agent once its WebSocket session is up: answered with
    /// `WebTransportRoute`, the relay the server chose for this member, if any.
    WebTransportRoute {
        #[ts(type = "bigint")]
        tag: u64,
    },
    /// Asked by a member's agent once its session is up and again before the grant expires:
    /// Citadel's relays (what `GetIceServers` mints), answered with `Relays`, so the agent's own
    /// dials carry them with no window involved. An older server answers this with an error.
    CitadelRelays {
        #[ts(type = "bigint")]
        tag: u64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WorkspaceTurnResponse {
    /// The list, with the limits a draft is checked against.
    Servers {
        servers: Vec<WorkspaceTurnServer>,
        limits: WorkspaceTurnLimits,
    },
    /// For an agent; carries credentials, so an agent never forwards it to a window. `None`
    /// with `reason` and `refusal` when there is nothing for this account, or the server failed.
    Relays {
        #[ts(type = "bigint")]
        tag: u64,
        grant: Option<WorkspaceRelayGrant>,
        reason: Option<String>,
        refusal: Option<WorkspaceTurnRefusal>,
    },
    /// `None` when no relay offers WebTransport to this member now; `reason` says why.
    WebTransportRoute {
        #[ts(type = "bigint")]
        tag: u64,
        route: Option<WebTransportRoute>,
        reason: Option<String>,
    },
    /// Every failed admin request, including the server's own failures (`Internal`).
    Refused {
        reason: String,
        refusal: WorkspaceTurnRefusal,
    },
}
