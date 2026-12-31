//! This computer's figures, for the About page of the person sitting at it (`MachineStats`).
//!
//! Counts and rates only. Nothing here names the computer, its owner, a file or another program,
//! and the agent sends none of it anywhere but to the page that asked.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// The answer to `InternalServiceRequest::MachineStats`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MachineStatsResponse {
    /// Always 0: the figures are the computer's, not a session's.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub agent: AgentFigures,
    /// `None` from an agent that cannot read the computer it runs on: the page's own.
    pub machine: Option<MachineFigures>,
}

/// The agent's own part in it.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AgentFigures {
    /// The version its binary was built as; `None` when the binary does not say.
    pub version: Option<String>,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub uptime_s: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub memory_bytes: Option<u64>,
    /// Its share of the whole computer, 0 to 100. `None` until two samples exist.
    pub cpu_percent: Option<f32>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MachineFigures {
    /// How busy it is, all cores together and each alone, 0 to 100. `None` until two samples
    /// exist: CPU use is what happened between them.
    pub cpu: Option<CpuUse>,
    /// Logical cores.
    pub cores: u32,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub memory_used_bytes: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub memory_total_bytes: u64,
    /// "macOS", "Windows", or the Linux distribution's name.
    pub system: String,
    pub system_version: Option<String>,
    /// As Rust names it: "aarch64", "x86_64".
    pub architecture: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct CpuUse {
    pub percent: f32,
    pub per_core: Vec<f32>,
}

/// The asker is not a page this agent admitted, or the figures could not be read.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MachineStatsFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub message: String,
}
