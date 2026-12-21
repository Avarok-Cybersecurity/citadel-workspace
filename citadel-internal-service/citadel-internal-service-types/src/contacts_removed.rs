//! What the agent tells a session's windows when contacts the server no longer lists are
//! removed from the account's local list: which, and, when the server kept it, who removed each
//! and when.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// Who removed a contact, from the side of the account told. The agent's own copy of the
/// protocol's `EndedBy`: the protocol's types reach the page through a separately published
/// package, which this notification does not wait on.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum ContactRemovedBy {
    /// This account, on this device or another of its devices.
    ThisAccount,
    /// The other account.
    Peer,
}

impl From<citadel_types::proto::EndedBy> for ContactRemovedBy {
    fn from(by: citadel_types::proto::EndedBy) -> Self {
        match by {
            citadel_types::proto::EndedBy::ThisAccount => Self::ThisAccount,
            citadel_types::proto::EndedBy::Peer => Self::Peer,
        }
    }
}

/// One contact the server no longer lists.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RemovedContact {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    /// As the local list knew it.
    pub peer_username: Option<String>,
    /// Who removed the contact, when the server kept it; `None` is unknown (a server that keeps
    /// no record, one too old to be asked, or a record past its retention).
    pub ended_by: Option<ContactRemovedBy>,
    /// When the server removed it, in ms since the Unix epoch, with `ended_by`.
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub at_ms: Option<u64>,
}

/// Contacts of session `cid` the server no longer lists, now removed from its local list.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ContactsRemovedNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub removed: Vec<RemovedContact>,
    pub request_id: Option<Uuid>,
}
