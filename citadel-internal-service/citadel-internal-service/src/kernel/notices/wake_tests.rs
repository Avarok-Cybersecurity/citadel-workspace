//! A member's wake as the agent raises it: who, the text it holds from them where the account
//! shows previews, and the wake link as the click target.

use super::*;
use crate::kernel::conversations::engine_fake::{FakeAgent, ME, PEER};
use crate::kernel::conversations::two_agents::{heard, said};
use crate::kernel::notices::decide::{decide, NoticeContext};
use citadel_internal_service_types::{MessageStatus, NoticeKind, NotificationPreview};
use citadel_multipath::Cid;

const TOKEN: &str = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";

fn arrived(style: WakeStyle) -> WakeArrived {
    WakeArrived {
        sender: Cid(PEER),
        sender_name: "Bob".into(),
        style,
        token: TOKEN.into(),
        expires_at_ms: 1,
    }
}

fn ctx(preview: NotificationPreview) -> NoticeContext {
    NoticeContext {
        cid: ME,
        account: "alice".into(),
        server_host: Some("acme.example".into()),
        preview,
        muted: false,
        focused: Vec::new(),
    }
}

fn with(text: Option<&str>, style: WakeStyle) -> NoticeSource {
    match source_of(arrived(style)).expect("a well-formed wake") {
        NoticeSource::Wake {
            peer,
            peer_username,
            style,
            token,
            ..
        } => NoticeSource::Wake {
            peer,
            peer_username,
            style,
            token,
            text: text.map(str::to_string),
        },
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_wake_names_its_sender_and_opens_its_link() {
    let notice = decide(
        &with(None, WakeStyle::Basic),
        &ctx(NotificationPreview::Text),
    )
    .expect("raised");
    assert_eq!(
        (notice.kind, notice.title.as_str(), notice.body.as_str()),
        (NoticeKind::Message, "Bob", "Sent you a notification")
    );
    assert_eq!(notice.target.open, format!("wake:{TOKEN}"));
    assert_eq!(notice.target.account, "alice");
}

/// Control: pass `text` through whatever the preview setting → the default shows the words.
#[test]
fn the_held_text_shows_only_where_the_account_shows_previews() {
    let source = with(Some("lunch at noon?"), WakeStyle::Persistent);
    let shown = decide(&source, &ctx(NotificationPreview::Text)).expect("raised");
    assert_eq!(shown.body, "lunch at noon?");
    let hidden = decide(&source, &ctx(NotificationPreview::SenderOnly)).expect("raised");
    assert_eq!(hidden.body, "Sent you a notification");
    assert!(!format!("{hidden:?}").contains("lunch"));
}

#[test]
fn a_call_wake_rings_through_a_mute_and_an_open_window_hides_the_rest() {
    let mut muted = ctx(NotificationPreview::Text);
    muted.muted = true;
    let call = decide(&with(None, WakeStyle::Call), &muted).expect("a call rings");
    assert_eq!(
        (call.kind, call.title.as_str(), call.body.as_str()),
        (NoticeKind::IncomingCall, "Bob is calling", "Incoming call")
    );
    assert_eq!(decide(&with(None, WakeStyle::Basic), &muted), None);
    let mut open = ctx(NotificationPreview::Text);
    open.focused = vec![None];
    assert_eq!(decide(&with(None, WakeStyle::Basic), &open), None);
}

#[test]
fn a_wake_whose_link_is_not_a_token_raises_nothing() {
    for token in [
        "",
        "short",
        &format!("{TOKEN}x"),
        "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abc&e",
    ] {
        let wake = WakeArrived {
            token: token.into(),
            ..arrived(WakeStyle::Basic)
        };
        assert_eq!(source_of(wake), None, "{token:?}");
    }
}

#[test]
fn the_text_is_the_senders_newest_and_only_while_unread() {
    let page = ConversationPage {
        peer_cid: PEER,
        page_number: 0,
        messages: vec![
            heard("m1", 1.0),
            heard("m2", 2.0),
            said("m3", ME, 3.0, MessageStatus::Sent),
        ],
        page_timestamps: citadel_internal_service_types::PageTimestamps {
            min_timestamp: 1.0,
            max_timestamp: 3.0,
        },
    };
    assert_eq!(
        newest_unread_text(&page, PEER, 1.0),
        Some("text of m2".into())
    );
    assert_eq!(newest_unread_text(&page, PEER, 0.0), None, "read already");
    let mut file = page.clone();
    file.messages[1].message_type = MessageType::FileTransfer;
    assert_eq!(
        newest_unread_text(&file, PEER, 1.0),
        None,
        "not words a person wrote"
    );
}

/// Control: return `source` unchanged from `with_text` → no text is found.
#[tokio::test]
async fn the_text_comes_from_the_accounts_own_store() {
    let agent = FakeAgent::default();
    let conversations = store(&agent, ME);
    conversations
        .append(PEER, &heard("m1", 1.0), Some("bob".into()), 1.0)
        .await
        .expect("kept");
    let found = with_text(&agent, ME, with(None, WakeStyle::Basic)).await;
    let NoticeSource::Wake { text, .. } = found else {
        panic!("{found:?}")
    };
    assert_eq!(text.as_deref(), Some("text of m1"));
    let stranger = FakeAgent::default();
    let none = with_text(&stranger, ME, with(None, WakeStyle::Basic)).await;
    assert!(matches!(none, NoticeSource::Wake { text: None, .. }));
}
