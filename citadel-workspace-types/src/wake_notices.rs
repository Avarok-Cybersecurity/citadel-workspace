//! Wake notices: one member wakes another's devices with a notice that names its sender, its kind
//! and a link to open (docs/plans/wake-notifications.md §4, wake-notifications-decisions.md).
//!
//! The server decides who may wake whom (the sender's `SendWakeNotice`, the recipient's
//! `WakePrefs`, rate limits) and signs each device's notice. What a notification shows is the
//! recipient's own rule, kept on their devices; the server never sees it.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Longest list of muted or allowed senders a recipient keeps.
pub const MAX_WAKE_PREF_SENDERS: usize = 256;

/// How a notice asks to be shown (owner decisions W1, W6). The UI chooses `Basic` unless the
/// sender says otherwise (W1); the server applies no default.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WakeKind {
    Basic,
    /// Stays until dismissed where the platform allows, sent with high urgency.
    Persistent,
    /// A call: high urgency.
    Call,
}

/// Who may wake the recipient, before `muted` and `allowed` are applied (W7).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WakeFrom {
    /// Anyone in the workspace who may send notices. The owner's default (W7).
    Workspace,
    /// Only the senders in `allowed`.
    AllowedOnly,
    /// Nobody.
    Nobody,
}

/// The recipient's rule for who may wake them, kept by the server because it decides whether a
/// push is sent at all. `muted` wins over `allowed`, and `allowed` over `wake_from: Workspace`;
/// `Nobody` admits no one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WakePrefs {
    pub wake_from: WakeFrom,
    pub muted: Vec<String>,
    pub allowed: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WakeNoticesRequest {
    /// Wake `to`'s devices: `SendWakeNotice`, and `to` takes notices from the caller. `target` is
    /// the in-app path the notice opens, checked as a secure link's is.
    Send {
        to: String,
        kind: WakeKind,
        target: String,
    },
    /// The caller's own `WakePrefs`.
    GetPrefs,
    /// Replace the caller's own `WakePrefs`.
    SetPrefs { prefs: WakePrefs },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WakeNoticesResponse {
    /// The notice went to the recipient's devices.
    Sent,
    /// Nothing was sent. The same answer whether the recipient has no device to wake, does not
    /// take notices from the caller, or is not a member, so it says nothing about which.
    NotDelivered,
    /// Too many notices: to this recipient, or from the caller this hour. Try after `retry_after_ms`.
    RateLimited {
        #[ts(type = "bigint")]
        retry_after_ms: u64,
    },
    /// The caller may not send notices here, or the server sends none; `reason` says which.
    Refused {
        reason: String,
    },
    Prefs {
        prefs: WakePrefs,
    },
    PrefsSaved,
}
