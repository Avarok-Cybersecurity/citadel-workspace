//! What to tell the user, from what happened and how they set the account.
//!
//! Pure: no locks, no store, no clock. The agent gathers the context
//! (raise.rs); everything that decides lives here and is tested on its own.
//!
//! - A muted account raises nothing but calls. A missed call is the one thing
//!   a user who muted the chatter still wants to hear.
//! - A window that has the conversation (for a message or a file) or the
//!   account (for anything else) in front of the user shows it already.
//! - The preview setting decides whether the text appears. `SenderOnly`, the
//!   default, says who wrote and not what. A call has no text to hide.
//! - The click target names the account, its server and the target id; never
//!   any content, which a URL would carry into history and logs.

use citadel_internal_service_types::{
    AppNotice, NativeNotice, NoticeKind, NoticeTarget, NotificationPreview,
};
use citadel_multipath::server::WakeStyle;

/// The longest message text a notice shows.
pub(crate) const PREVIEW_CHARS: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum NoticeSource {
    Message {
        peer: u64,
        peer_username: Option<String>,
        text: String,
    },
    PeerRequest {
        peer: u64,
        peer_username: Option<String>,
    },
    GroupInvite {
        peer: u64,
        peer_username: Option<String>,
    },
    FileOffer {
        peer: u64,
        peer_username: Option<String>,
        file_name: String,
    },
    IncomingCall {
        peer: u64,
        peer_username: Option<String>,
    },
    /// A member woke the account (`citadel_multipath::server::wake`). `text` is the newest unread
    /// message the account holds from them, if any; `token` the wake link a click opens.
    Wake {
        peer: u64,
        peer_username: Option<String>,
        style: WakeStyle,
        token: String,
        text: Option<String>,
    },
}

impl NoticeSource {
    pub(crate) fn peer(&self) -> u64 {
        kind_and_peer(self).1
    }

    fn name_slot(&mut self) -> &mut Option<String> {
        match self {
            NoticeSource::Message { peer_username, .. }
            | NoticeSource::PeerRequest { peer_username, .. }
            | NoticeSource::GroupInvite { peer_username, .. }
            | NoticeSource::FileOffer { peer_username, .. }
            | NoticeSource::IncomingCall { peer_username, .. }
            | NoticeSource::Wake { peer_username, .. } => peer_username,
        }
    }

    pub(crate) fn peer_username(&self) -> Option<&str> {
        match self {
            NoticeSource::Message { peer_username, .. }
            | NoticeSource::PeerRequest { peer_username, .. }
            | NoticeSource::GroupInvite { peer_username, .. }
            | NoticeSource::FileOffer { peer_username, .. }
            | NoticeSource::IncomingCall { peer_username, .. }
            | NoticeSource::Wake { peer_username, .. } => peer_username.as_deref(),
        }
        .filter(|n| !n.trim().is_empty())
    }

    pub(crate) fn with_peer_username(mut self, name: Option<String>) -> Self {
        *self.name_slot() = name;
        self
    }
}

/// The account a notice is for, as the agent knows it now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NoticeContext {
    pub cid: u64,
    pub account: String,
    pub server_host: Option<String>,
    pub preview: NotificationPreview,
    pub muted: bool,
    /// What each focused window of the account shows: a conversation, or the
    /// account with none open.
    pub focused: Vec<Option<u64>>,
}

pub(crate) fn decide(source: &NoticeSource, ctx: &NoticeContext) -> Option<NativeNotice> {
    let (kind, peer) = kind_and_peer(source);
    if ctx.muted && kind != NoticeKind::IncomingCall {
        return None;
    }
    let shown = match source {
        NoticeSource::Message { .. } | NoticeSource::FileOffer { .. } => {
            ctx.focused.contains(&Some(peer))
        }
        _ => !ctx.focused.is_empty(),
    };
    if shown {
        return None;
    }
    let previews = ctx.preview == NotificationPreview::Text;
    let (title, body, open) = match source {
        NoticeSource::Message {
            peer_username,
            text,
            ..
        } => (
            who(peer_username),
            if previews {
                text.chars().take(PREVIEW_CHARS).collect()
            } else {
                "New message".to_string()
            },
            format!("conversation:{peer}"),
        ),
        NoticeSource::FileOffer {
            peer_username,
            file_name,
            ..
        } => (
            who(peer_username),
            if previews {
                format!("Sent you {file_name}")
            } else {
                "Sent you a file".to_string()
            },
            format!("conversation:{peer}"),
        ),
        NoticeSource::PeerRequest { peer_username, .. } => (
            format!("{} wants to connect", who(peer_username)),
            "Open Citadel to accept or decline.".to_string(),
            "requests".to_string(),
        ),
        NoticeSource::GroupInvite { peer_username, .. } => (
            "Group invitation".to_string(),
            format!("{} invited you to a group.", who(peer_username)),
            "requests".to_string(),
        ),
        NoticeSource::IncomingCall { peer_username, .. } => (
            format!("{} is calling", who(peer_username)),
            "Incoming call".to_string(),
            format!("call:{peer}"),
        ),
        NoticeSource::Wake {
            peer_username,
            style,
            token,
            text,
            ..
        } => super::wake::wake_text(
            peer_username,
            *style,
            token,
            text.as_deref().filter(|_| previews),
        ),
    };
    Some(NativeNotice {
        cid: ctx.cid,
        kind,
        title,
        body,
        target: NoticeTarget {
            account: ctx.account.clone(),
            server_host: ctx.server_host.clone(),
            open,
        },
        id: None,
        request_id: None,
    })
}

/// The title and text the menu-bar app shows for an app's notice. One that carries someone else's
/// words says only its sender line unless the account shows previews; a reminder of the member's
/// own event always shows its title. A reminder fired late says so.
pub(crate) fn app_notice_text(
    notice: &AppNotice,
    late: bool,
    preview: NotificationPreview,
) -> (String, String) {
    let (title, body) = match &notice.sender_only {
        Some(line) if preview != NotificationPreview::Text => (line.clone(), String::new()),
        _ => (notice.title.clone(), notice.body.clone()),
    };
    if late {
        (format!("Missed: {title}"), body)
    } else {
        (title, body)
    }
}

fn kind_and_peer(source: &NoticeSource) -> (NoticeKind, u64) {
    match source {
        NoticeSource::Message { peer, .. } => (NoticeKind::Message, *peer),
        NoticeSource::PeerRequest { peer, .. } => (NoticeKind::PeerRequest, *peer),
        NoticeSource::GroupInvite { peer, .. } => (NoticeKind::GroupInvite, *peer),
        NoticeSource::FileOffer { peer, .. } => (NoticeKind::FileOffer, *peer),
        NoticeSource::IncomingCall { peer, .. } => (NoticeKind::IncomingCall, *peer),
        NoticeSource::Wake {
            peer,
            style: WakeStyle::Call,
            ..
        } => (NoticeKind::IncomingCall, *peer),
        NoticeSource::Wake { peer, .. } => (NoticeKind::Message, *peer),
    }
}

/// The last resort only: raise.rs looks the name up first and logs when nothing knows it.
pub(super) fn who(peer_username: &Option<String>) -> String {
    peer_username
        .clone()
        .unwrap_or_else(|| "Someone".to_string())
}

#[cfg(test)]
#[path = "decide_tests.rs"]
mod tests;
