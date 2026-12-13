//! The apps audit log's entries (`ListAudit`): who did what to which app, and when.

use crate::apps::{Capability, InstallScope};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AppsAuditEntry {
    #[ts(type = "bigint")]
    pub at_ms: u64,
    pub actor: String,
    pub app_id: String,
    pub install_id: Option<String>,
    pub event: AppsAuditEvent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AppsAuditEvent {
    Published {
        version: String,
    },
    Installed {
        scope: InstallScope,
    },
    Consented {
        version: String,
    },
    Updated {
        from: String,
        to: String,
    },
    RolledBack {
        to: String,
    },
    Suspended {
        reason: String,
    },
    Uninstalled {
        purged_storage: bool,
    },
    HeaderInjected {
        node_id: String,
    },
    HeaderRemoved {
        node_id: String,
    },
    /// Refused calls are counted per install, capability and day, never logged one by one.
    CallsRefused {
        capability: Capability,
        /// Days since the Unix epoch.
        day: u32,
        count: u32,
    },
    InstallRequested {
        node_id: String,
    },
}
