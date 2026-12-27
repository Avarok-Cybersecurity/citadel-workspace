//! What the agent's connection supervisor tells a session's windows.
//!
//! The supervisor keeps an account's links alive with no window open (agent
//! `kernel/supervisor`). Windows only watch: these notices drive the connection status, and
//! `ConfigCommand::Interest` is how an open chat or call asks for its peer to be kept
//! connected.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// Where the supervisor has got to, for the account or, with a `peer_cid`, for one peer.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum SupervisorState {
    /// Being brought back: the server link, or the dial to the peer.
    Healing,
    /// Back.
    Healed,
    /// An attempt failed; the agent tries again after its backoff. With `retrying` set, the
    /// notification says which attempt, why, and when the next one is due.
    Degraded,
    /// The server no longer held the session, so its link could not be reattached: the session
    /// is signed in afresh, and the server-link notifications that follow say how that went.
    SigningInAgain,
    /// No attempt is left for what `retrying` names.
    GaveUp,
}

/// What a numbered retry is about.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum RetryTarget {
    /// The protocol reattaching the session's link to its server, keeping the session.
    ServerLink,
    /// The agent signing the session in to its server again.
    ServerSignIn,
    /// A direct route to a peer the session reaches through the server relay.
    DirectRoute,
    /// The agent's watch for network changes, which tells it when to check its links.
    NetworkWatch,
}

/// Why an attempt did not succeed, in words a UI can choose its own copy for.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum RetryReason {
    /// Nothing could be reached.
    Unreachable,
    /// A connection opened, then ended before it was answered.
    Interrupted,
    /// No answer in time.
    TimedOut,
    /// The server answered no to this attempt.
    Refused,
    /// The server still held the session's previous link.
    ServerBusy,
    /// A server answered without naming the key the account's server is known by: it is asked
    /// again until one does.
    ServerNotConfirmed,
    /// This device could not make the attempt.
    Local,
    /// Only the relayed route is open so far.
    Relayed,
    /// The network watch ended, or could not be opened.
    WatchStopped,
}

/// Unsolicited: route it by `cid`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct SupervisorNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    /// The peer it is about; absent when it is about the account's server link.
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub state: SupervisorState,
    /// Always `None`: supervisor events are not answers to a request.
    pub request_id: Option<Uuid>,
    /// What is being retried, when the notification reports a numbered attempt or how the
    /// attempts ended. Absent for the plain link states.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub retrying: Option<RetryTarget>,
    /// 1-based: the attempt this is about.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub attempt: Option<u32>,
    /// Why the attempt did not succeed.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub reason: Option<RetryReason>,
    /// Milliseconds from when this was sent until the next attempt; absent when none is due.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub next_retry_ms: Option<u32>,
}
