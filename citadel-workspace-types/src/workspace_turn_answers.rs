//! Every `WorkspaceTurn` answer (`WorkspaceTurnResponse`), and what one says besides the servers: why a request was refused, as a kind
//! a client can branch on, and the limits a draft is checked against, as data, so a client reads
//! them from the server rather than restating the constants.

use crate::datagram_pair::DatagramPairGrant;
use crate::web_transport_route::WebTransportRoute;
use crate::workspace_turn::{WorkspaceRelayGrant, WorkspaceTurnServer};
use crate::workspace_turn::{
    MAX_TURN_LABEL_CHARS, MAX_TURN_PASSWORD_CHARS, MAX_TURN_REGION_CHARS,
    MAX_TURN_REST_LIFETIME_SECS, MAX_TURN_SHARED_SECRET_CHARS, MAX_TURN_URLS,
    MAX_TURN_USERNAME_CHARS, MAX_WORKSPACE_TURN_SERVERS, MIN_TURN_PASSWORD_CHARS,
    MIN_TURN_REST_LIFETIME_SECS, MIN_TURN_SHARED_SECRET_CHARS,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Why a `WorkspaceTurn` request got no servers. Every failure answers with one of these.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WorkspaceTurnRefusal {
    /// The account lacks `ManageNetwork`.
    Permission,
    /// The draft failed validation; the reason names the field (and a URL by position).
    Invalid,
    /// No server has that id.
    NotFound,
    /// The workspace already has `max_servers`.
    Limit,
    /// This workspace server has no key to seal credentials with.
    NoKey,
    /// A stored server's credentials could not be opened: they must be entered again.
    Unreadable,
    /// A member's agent asked, and the member's role may not use relays.
    NotForYourRole,
    /// A member's agent asked, and no enabled server could be offered.
    NoneConfigured,
    /// The server failed while answering (storage, sealing or clock). Logged on the server.
    Internal,
}

fn count(n: usize) -> u32 {
    u32::try_from(n).expect("a TURN limit fits in u32")
}

/// The bounds `validate_turn_draft` and the server enforce, sent with every list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WorkspaceTurnLimits {
    pub max_servers: u32,
    pub max_urls: u32,
    pub max_label_chars: u32,
    pub max_region_chars: u32,
    pub min_rest_lifetime_secs: u32,
    pub max_rest_lifetime_secs: u32,
    pub min_shared_secret_chars: u32,
    pub max_shared_secret_chars: u32,
    pub min_password_chars: u32,
    pub max_password_chars: u32,
    pub max_username_chars: u32,
}

impl WorkspaceTurnLimits {
    /// The limits this build enforces: the constants, as data.
    pub fn current() -> Self {
        Self {
            max_servers: count(MAX_WORKSPACE_TURN_SERVERS),
            max_urls: count(MAX_TURN_URLS),
            max_label_chars: count(MAX_TURN_LABEL_CHARS),
            max_region_chars: count(MAX_TURN_REGION_CHARS),
            min_rest_lifetime_secs: MIN_TURN_REST_LIFETIME_SECS,
            max_rest_lifetime_secs: MAX_TURN_REST_LIFETIME_SECS,
            min_shared_secret_chars: count(MIN_TURN_SHARED_SECRET_CHARS),
            max_shared_secret_chars: count(MAX_TURN_SHARED_SECRET_CHARS),
            min_password_chars: count(MIN_TURN_PASSWORD_CHARS),
            max_password_chars: count(MAX_TURN_PASSWORD_CHARS),
            max_username_chars: count(MAX_TURN_USERNAME_CHARS),
        }
    }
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
    /// For an agent; its grant carries a credential (the URL), so an agent never forwards it to a
    /// window. `None` with `reason` and `refusal` when there is no pair for this request.
    DatagramPair {
        #[ts(type = "bigint")]
        tag: u64,
        grant: Option<DatagramPairGrant>,
        reason: Option<String>,
        refusal: Option<WorkspaceTurnRefusal>,
    },
    /// Every failed admin request, including the server's own failures (`Internal`).
    Refused {
        reason: String,
        refusal: WorkspaceTurnRefusal,
    },
}
