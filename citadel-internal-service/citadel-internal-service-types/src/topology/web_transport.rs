//! A relay's WebTransport edge, as the network view shows it on the relay's node.
//!
//! The agent connects over the WebSocket first and measures the edge its workspace server chose
//! in the background; a live session moves onto it only with reattach v3 (`Active`). It names no
//! host: the relay's own address is its node's `relay_address`, the one key that may carry one.

use serde::{Deserialize, Serialize};

#[cfg(feature = "typescript")]
use ts_rs::TS;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct WebTransportCapability {
    pub state: WebTransportState,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum WebTransportState {
    /// The edge was offered and is being measured.
    Probing,
    /// Measured and working: a path the session could move onto.
    Standby,
    /// The measurement failed: the session stays on the WebSocket.
    Unreachable,
    /// The live session runs over it (reattach v3; never set before it exists).
    Active,
}
