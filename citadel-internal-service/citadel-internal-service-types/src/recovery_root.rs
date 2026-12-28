//! Whether this agent can make an account a new recovery phrase, asked before the person is
//! (`InternalServiceRequest::RecoveryRoot`).

use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use ts_rs::TS;
use uuid::Uuid;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum RecoveryRootState {
    /// This agent holds the account's root: a new phrase can be made here.
    Held,
    /// This agent holds the account's file keys only: the installed agent makes a new phrase.
    ElsewhereOnThisDevice,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RecoveryRoot {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    /// `None` when it cannot be told, for the reason in `message`.
    pub state: Option<RecoveryRootState>,
    pub message: Option<String>,
    pub request_id: Option<Uuid>,
}
