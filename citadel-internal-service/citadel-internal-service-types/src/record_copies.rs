//! The list of who asked for, or gave, this agent's account records (docs/AGENT-HANDOVER.md):
//! one row per connection and outcome, never what a record holds.

use crate::{HandoverRefusal, HandoverRefusalDetail};
use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use ts_rs::TS;
use uuid::Uuid;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum RecordCopyOutcome {
    /// The records were lent: the page keeps a copy, and this agent stays the writer.
    Lent,
    /// This agent took records in.
    Taken,
    Refused {
        reason: HandoverRefusal,
        detail: Option<HandoverRefusalDetail>,
        /// The refused request would have given this agent records, not asked for them.
        taking: bool,
    },
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RecordCopy {
    /// The address the connection's handshake named; `None` for a program that sent none.
    pub origin: Option<String>,
    /// What the program said of itself in its handshake, cut short; never checked.
    pub user_agent: Option<String>,
    pub outcome: RecordCopyOutcome,
    /// Unix milliseconds.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub first_ms: u64,
    /// Unix milliseconds.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub last_ms: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RecordCopies {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    /// When this agent began the list, in Unix milliseconds: it says nothing of the time before.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub since_ms: u64,
    /// Latest first.
    pub copies: Vec<RecordCopy>,
    pub request_id: Option<Uuid>,
}
