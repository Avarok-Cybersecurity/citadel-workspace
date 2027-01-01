//! Connection records, as the page sees them (docs/plans/vpn/19-connection-records.md): what an
//! account chose for its own connections, what each server states, what a person who lends keeps,
//! and why records cannot be written.

use serde::{Deserialize, Serialize};

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// What an offered server keeps of this account's connections.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnRecords {
    Counts,
    Connections { days: u16 },
}

/// The account's own choice, for its connections through every server. Changed by
/// `VpnAction::ChooseRecords` alone.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnRecordsChoice {
    ServerSetting,
    On,
    Off,
}

/// What a server states of records, whoever uses it.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnRecordsStated {
    /// Whether it records an account that has `VpnRecordsChoice::ServerSetting`.
    pub on: bool,
    /// How long it keeps a record; also with `on` false, for an account that chose `On`.
    pub days: u16,
}

/// That server `cid` may keep the account's connections for `days`.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnRecordsAgreed {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub days: u16,
}

/// The account's records in its `VpnView`.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnMyRecords {
    pub choice: VpnRecordsChoice,
    /// What the server in use keeps, as it confirmed last; `None` while no tunnel is open.
    pub kept: Option<VpnRecords>,
    /// The choice was changed and the server in use has not confirmed it. After a change to
    /// `Off` nothing is sent until it does.
    pub waiting: bool,
}

/// What a person who lends keeps of the connections through their computer.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnLendRecords {
    /// Whether connections of people who made no choice of their own are recorded.
    pub on: bool,
    /// 1 to 365. Said also with `on` false: whoever uses the line may turn records on.
    pub days: u16,
    /// The most the records may take on this computer's disk, in megabytes.
    pub most_mb: u32,
}

/// Why connection records cannot be written.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnCannotWriteWhy {
    /// The disk does not take them.
    Disk,
    /// They reached the size allowed for them.
    Full,
}

/// Records that cannot be written now: connections that would be recorded are refused.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnCannotWrite {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub since_utc_ms: u64,
    pub why: VpnCannotWriteWhy,
    /// How many connections it ended. Never whose.
    pub ended: u32,
}
