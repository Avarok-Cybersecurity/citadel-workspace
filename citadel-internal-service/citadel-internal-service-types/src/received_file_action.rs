//! Opening a file the agent received, with the operating system's default application, or
//! showing it in the system file manager.
//!
//! The page names the file by the saved path the agent itself reported, with the peer it came
//! from; that path is only a lookup key. The agent opens the path it recorded, after checking
//! it is still that file, still inside its transfer folder, and not a program. Which file types
//! count as programs is the agent's decision alone: `Inspect` asks it, so a page never keeps a
//! list of its own.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum ReceivedFileActionKind {
    /// Every check, nothing launched: says whether `Open` would be allowed.
    Inspect,
    /// Open with the system's default application. Refused for programs and scripts.
    Open,
    /// Show the file in the system file manager. Allowed for every received file.
    Reveal,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum ReceivedFileRefusal {
    /// The agent has no record of receiving this file for this session.
    NotReceived,
    /// The file was deleted or moved after it arrived.
    Gone,
    /// The file on disk is no longer the one that arrived.
    Replaced,
    /// The file is not inside the agent's transfer folder.
    OutsideTransfers,
    /// Not a regular file (a folder, a link, a device).
    NotAFile,
    /// A program or script: `Open` is refused, `Reveal` is not.
    Executable,
    /// The system did not open or show the file.
    LaunchFailed,
    /// This agent keeps no files on disk.
    NoFilesystem,
    /// The device's other agent has the file: the installed one while the page uses its own, or
    /// the page's while the file has not been moved yet.
    HeldElsewhere,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ReceivedFileActionSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub action: ReceivedFileActionKind,
    /// Whether `Open` is allowed for this file; false for programs and scripts.
    pub openable: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ReceivedFileActionFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub action: ReceivedFileActionKind,
    pub refusal: ReceivedFileRefusal,
    /// A sentence for the person, ready to show.
    pub message: String,
}
