//! An account deleted in the browser while the installed agent was away, as the page tells that
//! agent (docs/AGENT-HANDOVER.md, "Accounts deleted meanwhile").

use crate::bytes_debug_fmt;
use custom_debug::Debug;
use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use ts_rs::TS;

/// What ended an account in the browser. Only `Deleted` is written.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum RemovalAct {
    /// Its server deleted it.
    Deleted,
    /// It was removed from this device.
    Removed,
}

/// An account that ended in the browser, signed with the account's own signing key. The installed
/// agent removes its copy of that account, if it has one under that key.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RemovalNote {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub act: RemovalAct,
    #[debug(with = bytes_debug_fmt)]
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
    #[serde(with = "crate::wire_bytes")]
    pub public_key: Vec<u8>,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub made_at_ms: u64,
    #[debug(with = bytes_debug_fmt)]
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
    #[serde(with = "crate::wire_bytes")]
    pub signature: Vec<u8>,
}

/// A note the installed agent needs no more: it removed that account, or has none under that key.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct SettledRemoval {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub made_at_ms: u64,
}
