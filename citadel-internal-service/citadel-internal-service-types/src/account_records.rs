//! What one agent gives another at a hand-over (docs/AGENT-HANDOVER.md).

use crate::{AccountRecord, RemovalNote, SettledRemoval, WriterLease};
use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use ts_rs::TS;

/// Every record one agent holds, with the lease it knows of.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountRecords {
    pub lease: Option<WriterLease>,
    pub records: Vec<AccountRecord>,
    /// The accounts deleted in the browser while the installed agent was away. Absent from an older
    /// page.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub removed: Option<Vec<RemovalNote>>,
    /// Of the notes this connection brought, those the installed agent needs no more. Absent from
    /// an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub settled: Option<Vec<SettledRemoval>>,
    /// The numbers whose account here has another key than the one this connection signed with:
    /// neither side takes the other's. Absent from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(type = "Array<bigint> | null", optional = nullable))]
    pub another: Option<Vec<u64>>,
}
