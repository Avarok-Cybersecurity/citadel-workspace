//! The server holds a message for the peer's device (kernel/ilm/peer_mailbox.rs): the stored
//! message says so while it is still "sent", and the windows are told.

use super::engine::{store, Engine};
use super::engine_fake::*;
use citadel_internal_service_types::{ConversationEventKind, MessageStatus};

async fn held_of(agent: &FakeAgent, id: &str) -> Option<bool> {
    let (_, page, index) = store(agent, ME).find(PEER, id).await.unwrap()?;
    page.messages[index].held_by_server
}

/// Control: have `held_by_server` in acknowledged.rs mark nothing → the message reads as not
/// held, and the window is not told.
#[tokio::test]
async fn a_sent_message_the_server_holds_says_so_and_the_windows_are_told() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    let id = engine
        .send(&agent, ME, PEER, outgoing("later"))
        .await
        .unwrap()
        .unwrap()
        .id;
    assert_eq!(held_of(&agent, &id).await, None);

    engine
        .held_by_server(&agent, ME, PEER, std::slice::from_ref(&id))
        .await
        .unwrap();

    assert_eq!(held_of(&agent, &id).await, Some(true));
    let told = agent.events().into_iter().any(|(kind, message, _)| {
        kind == ConversationEventKind::Updated && message.as_deref() == Some(id.as_str())
    });
    assert!(told, "the windows were not told");
}

#[tokio::test]
async fn a_delivered_message_is_not_marked_held() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    let id = engine
        .send(&agent, ME, PEER, outgoing("already"))
        .await
        .unwrap()
        .unwrap()
        .id;
    engine
        .acknowledged(&agent, ME, PEER, std::slice::from_ref(&id))
        .await
        .unwrap();

    engine
        .held_by_server(&agent, ME, PEER, std::slice::from_ref(&id))
        .await
        .unwrap();

    assert_eq!(status_of(&agent, &id).await, Some(MessageStatus::Delivered));
    assert_eq!(
        held_of(&agent, &id).await,
        None,
        "a delivered message marked held"
    );
}
