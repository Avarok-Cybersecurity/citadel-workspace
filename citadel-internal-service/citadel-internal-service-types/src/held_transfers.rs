//! Which file transfers the agent is moving for a session, and how the ones
//! that ended did.
//!
//! The agent owns a transfer: it holds the SDK stream, and its ticks name the
//! request that started it. A page that reloads, or whose agent restarted,
//! keeps a record of the transfer and nothing else, so it asks. A stream that
//! is neither live nor finished here is one the agent no longer holds, which
//! after a restart means it is gone and will not finish by itself.

use crate::ObjectId;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// A transfer stream that ended while the agent was running.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct FinishedFileTransfer {
    /// The request id its ticks carried.
    pub request_id: Uuid,
    /// True when it completed; false when it ended any other way.
    pub complete: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct HeldFileTransfersSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    /// Request ids of the transfer streams still moving.
    pub moving: Vec<Uuid>,
    /// Streams that ended since the session began, most recent last (bounded).
    pub finished: Vec<FinishedFileTransfer>,
    /// Offers that arrived and are still waiting for an answer.
    #[cfg_attr(feature = "typescript", ts(type = "Array<ObjectId>"))]
    pub offers: Vec<ObjectId>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct HeldFileTransfersFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub message: String,
}
