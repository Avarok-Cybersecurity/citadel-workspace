//! A message's link card: stored, announced and sent with it, and sent again with it.

use super::engine::{store, Engine};
use super::engine_fake::*;
use super::outbound::Outgoing;
use citadel_internal_service_types::{LinkPreview, LinkPreviewImage, MessageStatus};
use std::sync::atomic::Ordering;

fn card() -> LinkPreview {
    LinkPreview {
        url: "https://example.com/a".into(),
        title: Some("A title".into()),
        site_name: None,
        image: Some(LinkPreviewImage {
            jpeg_base64: "/9j/4AAQ".into(),
            width: 560,
            height: 293,
        }),
    }
}

fn with_card(card: LinkPreview) -> Outgoing {
    Outgoing {
        link_preview: Some(card),
        ..outgoing("https://example.com/a")
    }
}

#[tokio::test]
async fn a_card_is_kept_with_its_message_and_goes_out_again_on_a_retry() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    agent.link_down.store(true, Ordering::SeqCst);
    let failed = engine.send(&agent, ME, PEER, with_card(card())).await;
    assert!(failed.is_err());
    let (_, page, index) = store(&agent, ME).find(PEER, "id-0").await.unwrap().unwrap();
    assert_eq!(page.messages[index].link_preview, Some(card()));
    assert_eq!(page.messages[index].status, MessageStatus::Failed);

    agent.link_down.store(false, Ordering::SeqCst);
    engine.resend(&agent, ME, PEER, "id-0").await.expect("sent");
    let sent = agent.sent.lock().last().cloned().expect("bytes");
    match super::command::read(&sent) {
        Some(super::command::Inbound::Message { envelope, .. }) => {
            assert_eq!(envelope.link_preview, Some(card()));
        }
        other => panic!("a message, not {other:?}"),
    }
}

/// A window cannot make the agent send what a peer would throw away; the message still goes.
#[tokio::test]
async fn a_card_outside_the_limits_is_left_out_and_the_message_sent() {
    let agent = FakeAgent::with_window();
    let huge = LinkPreview {
        title: Some("t".repeat(10_000)),
        ..card()
    };
    let sent = Engine::default()
        .send(&agent, ME, PEER, with_card(huge))
        .await
        .expect("sent")
        .expect("stored");
    assert_eq!(sent.link_preview, None);
    assert_eq!(sent.status, MessageStatus::Sent);
}
