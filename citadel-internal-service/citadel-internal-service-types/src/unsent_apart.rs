//! What a browser's own version of an account still has to send (docs/AGENT-HANDOVER.md).

use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use ts_rs::TS;

/// How many messages a person wrote are still to be sent from this browser's version of an account.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct UnsentApart {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    /// The host, or the address, of the server that version signs in to.
    pub server: String,
    pub messages: u32,
}
