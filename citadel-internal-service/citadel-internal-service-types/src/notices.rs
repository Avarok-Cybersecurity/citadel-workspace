//! Native notifications (multi-window mw6): what the agent tells the menu-bar
//! app to show, and the account rows it lists.
//!
//! The notice plane is not a session's: one subscriber hears every signed-in
//! account on this computer, so it is open only to the native app that started
//! the agent, which proves it with the launch token it put in the agent's
//! environment (never a command-line argument, never logged).

use crate::plaintext_debug_fmt;
use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// What a notice is about.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum NoticeKind {
    Message,
    PeerRequest,
    GroupInvite,
    FileOffer,
    IncomingCall,
    /// The account's resume credential has run out: a click opens its sign-in.
    SignInNeeded,
    /// The VPN stopped by itself, and traffic goes out without it: a click opens its settings.
    VpnTurnedOff,
    /// An app's notice (a Calendar reminder): a click opens the node it names.
    App,
}

/// Where a click on a notice opens. The client builds the URL from its own
/// origin; this names the account, its workspace server and the target only.
/// It never carries message content: a link is shareable and lands in history.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NoticeTarget {
    pub account: String,
    /// The workspace server as the user typed it; absent from older sessions.
    pub server_host: Option<String>,
    /// `conversation:<peer>`, `call:<peer>`, `requests`, `node:<node id>` for an app's notice, or
    /// `sign-in` for the account's sign-in, or `settings:vpn`.
    pub open: String,
}

/// One OS notification to raise.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NativeNotice {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub kind: NoticeKind,
    pub title: String,
    /// The message text only when the account shows previews; otherwise a
    /// description of what happened.
    #[debug(with = plaintext_debug_fmt)]
    pub body: String,
    pub target: NoticeTarget,
    /// Shown again under the same id, a notice replaces the one already shown instead of adding
    /// a second (an app notice's id); `None` for one that is never repeated.
    pub id: Option<String>,
    pub request_id: Option<Uuid>,
}

/// A signed-in account, as the menu-bar app lists it.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountRow {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub username: String,
    pub server_host: Option<String>,
    /// Unread messages across the account's conversations.
    pub unread: u32,
    pub muted: bool,
}

/// The account rows, on subscribing and whenever one changes.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NoticeRows {
    /// 0: the rows are every account's, not one session's.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub rows: Vec<AccountRow>,
    pub request_id: Option<Uuid>,
}

/// A notice-plane request was refused: no token configured, or the wrong one.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NoticeFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

/// Whether anything on the agent's side shows its native notices, told to every
/// window that declared it hosts no ILM of its own: on declaring (in
/// `AgentCapabilities::notices_heard`) and here whenever it changes -- the
/// menu-bar app subscribed, or its connection went away.
///
/// A window that leaves a hosted message to the agent must know someone will
/// show it: Windows and Linux have no notifier, so there the window shows it.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NoticesHeardNotification {
    /// 0: the notice plane is the agent's, not a session's.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub heard: bool,
    pub request_id: Option<Uuid>,
}
