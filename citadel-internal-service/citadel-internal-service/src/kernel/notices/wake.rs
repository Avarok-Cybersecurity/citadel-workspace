//! A member's wake, told by the server to the account's live session (`LiveSessionWake`,
//! citadel-multipath `server::wake`), raised as a native notice. The agent shows the newest
//! unread message it holds from the sender where the account shows previews (sender text D,
//! docs/plans/wake-notifications-decisions.md); the server never had it. A click opens the wake
//! link, which the page resolves through this account's session alone.

use super::decide::{who, NoticeSource, PREVIEW_CHARS};
use crate::kernel::conversations::engine::store;
use crate::kernel::conversations::ConversationIo;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{ConversationPage, MessageType};
use citadel_multipath::server::{WakeArrived, WakeStyle};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::Ratchet;

/// What reads the server's wake frames before the session's windows (kernel/c2s_reader.rs).
pub(crate) trait LiveWakes: Send + Sync {
    /// Whether `frame` goes on to session `cid`'s windows. A wake stops here: no window reads it.
    fn on_server_frame(&self, cid: u64, frame: &[u8]) -> bool;
}

impl<T: IOInterface + Sync, R: Ratchet> LiveWakes for CitadelWorkspaceService<T, R> {
    fn on_server_frame(&self, cid: u64, frame: &[u8]) -> bool {
        match WakeArrived::decode(frame) {
            None => true,
            Some(Err(e)) => {
                warn!(target: "citadel", "[NOTICES] {cid}: an unreadable wake: {e:?}");
                false
            }
            Some(Ok(wake)) => {
                match source_of(wake) {
                    Some(source) => self.raise_notice(cid, source),
                    None => {
                        warn!(target: "citadel", "[NOTICES] {cid}: a wake with a malformed link")
                    }
                }
                false
            }
        }
    }
}

/// 32 random bytes, base64url without padding, as the server mints a wake link's token.
fn is_token(token: &str) -> bool {
    token.len() == 43
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The notice a wake raises, before its text is looked up; none for a malformed link, which a
/// click target must never carry.
pub(crate) fn source_of(wake: WakeArrived) -> Option<NoticeSource> {
    is_token(&wake.token).then(|| NoticeSource::Wake {
        peer: wake.sender.0,
        peer_username: Some(wake.sender_name).filter(|n| !n.trim().is_empty()),
        style: wake.style,
        token: wake.token,
        text: None,
    })
}

/// The newest message `peer` wrote on `page`, if the conversation has unread messages and it is
/// text a person wrote.
pub(crate) fn newest_unread_text(
    page: &ConversationPage,
    peer: u64,
    unread: f64,
) -> Option<String> {
    if unread <= 0.0 {
        return None;
    }
    let theirs = page.messages.iter().rev().find(|m| m.sender_cid == peer)?;
    matches!(
        theirs.message_type,
        MessageType::Text | MessageType::Markdown
    )
    .then(|| theirs.content.clone())
}

/// `source` with the text the account holds from the waking member, for a wake; any other source
/// as it is. An unreadable store shows no text.
pub(crate) async fn with_text(
    io: &dyn ConversationIo,
    cid: u64,
    source: NoticeSource,
) -> NoticeSource {
    let NoticeSource::Wake {
        peer,
        peer_username,
        style,
        token,
        text: None,
    } = source
    else {
        return source;
    };
    let text = match held_text(io, cid, peer).await {
        Ok(text) => text,
        Err(e) => {
            warn!(target: "citadel", "[NOTICES] {cid}: conversation with {peer} unreadable: {e}");
            None
        }
    };
    NoticeSource::Wake {
        peer,
        peer_username,
        style,
        token,
        text,
    }
}

async fn held_text(
    io: &dyn ConversationIo,
    cid: u64,
    peer: u64,
) -> crate::kernel::conversations::kv::KvResult<Option<String>> {
    let conversations = store(io, cid);
    let Some(meta) = conversations.load_metadata(peer).await? else {
        return Ok(None);
    };
    let page = conversations.load_page(peer, meta.latest_page).await?;
    Ok(page.and_then(|page| newest_unread_text(&page, peer, meta.unread_count)))
}

/// A wake's title, text and target. `text` is shown only where the account shows previews (the
/// caller passes none otherwise); without it the notice says who and how they asked.
pub(super) fn wake_text(
    peer_username: &Option<String>,
    style: WakeStyle,
    token: &str,
    text: Option<&str>,
) -> (String, String, String) {
    let title = match style {
        WakeStyle::Call => format!("{} is calling", who(peer_username)),
        WakeStyle::Basic | WakeStyle::Persistent => who(peer_username),
    };
    let body = match (text, style) {
        (Some(text), _) => text.chars().take(PREVIEW_CHARS).collect(),
        (None, WakeStyle::Call) => "Incoming call".to_string(),
        (None, WakeStyle::Basic | WakeStyle::Persistent) => "Sent you a notification".to_string(),
    };
    (title, body, format!("wake:{token}"))
}

#[cfg(test)]
#[path = "wake_tests.rs"]
mod tests;
