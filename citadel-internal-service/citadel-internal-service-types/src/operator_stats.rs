//! The operator dashboard (`docs/plans/operator-dashboard/PLAN.md`): a page asks the agent, and
//! only an agent holding the owner's operator key signs a read to the control plane and passes on
//! what it answered. The key and the signature never reach the page: a response carries the
//! control plane's status and JSON body, nothing else.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum OperatorStatsAction {
    /// Whether this agent holds an operator key. Answered locally; nothing is sent.
    Probe,
    /// The snapshot the control plane's cron last wrote.
    Snapshot,
    /// A live pull from every workspace, which the control plane rate limits.
    FetchNew,
}

/// The control plane's answer to a signed read, passed on as it came. `Probe` is answered with
/// status 200 and an empty body.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct OperatorStatsResponse {
    /// Always 0: the agent's own key answers, for no session.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub action: OperatorStatsAction,
    pub status: u16,
    pub body: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum OperatorStatsRefusal {
    /// This agent holds no operator key (or is an agent in a page). The usual answer.
    NotAvailable,
    /// The control plane could not be reached, or did not answer in time.
    Unreachable,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct OperatorStatsFailure {
    /// Always 0: the agent's own key answers, for no session.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub action: OperatorStatsAction,
    pub refusal: OperatorStatsRefusal,
}
