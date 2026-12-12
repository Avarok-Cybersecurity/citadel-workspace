//! What one of this computer's agents does about messages the other holds.

use super::changes::ChangeTo;
use super::command::{self, AckKind};
use super::engine::{store, Engine};
use super::engine_fake::*;
use super::history_note::{taken_over, NOTE};
use super::io::ConversationIo;
use super::kv::ConversationKv;
use super::two_agents::heard;
use citadel_internal_service_types::{
    EarlierMessages::{self, *},
    InternalServiceRequest as Request, InternalServiceResponse as Response, MessageStatus,
};
use std::sync::atomic::Ordering;
use uuid::Uuid;

async fn page(engine: &Engine, agent: &FakeAgent) -> (usize, EarlierMessages) {
    let request = Request::ConversationPage {
        request_id: Uuid::new_v4(),
        cid: ME,
        peer_cid: PEER,
        page: None,
    };
    match engine.answer(agent, request).await {
        Response::ConversationPageResponse(p) => {
            (p.page.map_or(0, |page| page.messages.len()), p.earlier)
        }
        other => panic!("{other:?}"),
    }
}

async fn listed(engine: &Engine, agent: &FakeAgent) -> Vec<u64> {
    let request = Request::ConversationList {
        request_id: Uuid::new_v4(),
        cid: ME,
    };
    match engine.answer(agent, request).await {
        Response::ConversationListResponse(list) => list.with_installed_agent,
        other => panic!("{other:?}"),
    }
}

async fn clear(engine: &Engine, agent: &FakeAgent) -> Response {
    let request = Request::ConversationClear {
        request_id: Uuid::new_v4(),
        cid: ME,
        peer_cid: PEER,
    };
    engine.answer(agent, request).await
}

/// The same computer once the agent is gone: the account came over, its conversations did not.
fn the_browser_after(installed: &FakeAgent) -> FakeAgent {
    let browser = FakeAgent::with_window();
    let values = installed.account.0.lock().clone();
    *browser.account.0.lock() = values;
    browser.in_page.store(true, Ordering::SeqCst);
    browser
}

#[tokio::test]
async fn the_agent_in_a_page_says_whose_earlier_messages_are_with_the_installed_one() {
    let (installed, engine) = (FakeAgent::with_window(), Engine::default());
    engine
        .delivered(&installed, from_peer(chat("m1", "hello")))
        .await;
    // The installed agent itself has them all.
    assert_eq!(page(&engine, &installed).await, (1, AllHere));
    assert!(listed(&engine, &installed).await.is_empty());

    let (browser, engine) = (the_browser_after(&installed), Engine::default());
    assert_eq!(page(&engine, &browser).await, (0, WithInstalledAgent));
    assert_eq!(listed(&engine, &browser).await, [PEER]);
    let edit = engine.revise_own(&browser, ME, PEER, "m1", Some("changed".into()));
    let refused = edit.await.unwrap_err();
    assert!(refused.contains("Start it"), "{refused}");
    // Cleared here: they are to be deleted there, so they are no longer promised.
    let cleared = clear(&engine, &browser).await;
    assert!(matches!(cleared, Response::ConversationUpdated(_)));
    assert_eq!(page(&engine, &browser).await, (0, AllHere));
    assert!(listed(&engine, &browser).await.is_empty());
}

#[tokio::test]
async fn a_conversation_cleared_at_the_installed_agent_is_no_longer_promised() {
    let (installed, engine) = (FakeAgent::with_window(), Engine::default());
    engine
        .delivered(&installed, from_peer(chat("m1", "hello")))
        .await;
    clear(&engine, &installed).await;
    let browser = the_browser_after(&installed);
    assert_eq!(page(&Engine::default(), &browser).await, (0, AllHere));
}

#[tokio::test]
async fn an_installed_agent_that_left_no_note_may_hold_any() {
    let browser = the_browser_after(&FakeAgent::default());
    let engine = Engine::default();
    assert_eq!(page(&engine, &browser).await, (0, AllHere));
    taken_over(browser.account_kv(ME).as_ref()).await.unwrap();
    assert_eq!(page(&engine, &browser).await, (0, MaybeWithInstalledAgent));
    // One that did leave a note is taken at its word.
    let note = br#"{"peers":[]}"#.to_vec();
    browser.account.set(NOTE, note).await.unwrap();
    taken_over(browser.account_kv(ME).as_ref()).await.unwrap();
    assert_eq!(page(&engine, &browser).await, (0, AllHere));
}

#[tokio::test]
async fn what_comes_for_a_message_not_here_is_kept_and_for_one_here_is_not() {
    let (agent, engine) = (FakeAgent::with_window(), Engine::default());
    engine
        .delivered(&agent, from_peer(chat("here", "hello")))
        .await;
    for id in ["here", "elsewhere"] {
        let read = command::ack(AckKind::Read, id, 1.0);
        assert!(engine.delivered(&agent, from_peer(read)).await);
        // ILM says so too, and once it is read there is nothing in that to apply.
        let ids = [id.to_string()];
        engine.acknowledged(&agent, ME, PEER, &ids).await.unwrap();
    }
    let changes = store(&agent, ME).load_changes(PEER).await.unwrap();
    let waiting: Vec<&str> = changes.waiting.iter().map(|w| w.id.as_str()).collect();
    assert_eq!(waiting, ["elsewhere", "elsewhere"]);
    let ChangeTo::Patch(first) = &changes.waiting[0].change else {
        panic!("not a receipt");
    };
    assert_eq!(first.status, Some(MessageStatus::Read));
}

#[tokio::test]
async fn what_a_peer_can_leave_waiting_is_bounded() {
    let agent = FakeAgent::default();
    let s = store(&agent, ME);
    let edit = |contents: String| ChangeTo::Edit {
        by: PEER,
        contents,
        edited_at: 1.0,
    };
    for n in 0..600 {
        let id = format!("id {n}");
        let kept = s.keep_if_elsewhere(PEER, &id, edit(String::new()));
        kept.await.unwrap();
    }
    let waiting = s.load_changes(PEER).await.unwrap().waiting;
    assert_eq!((waiting.len(), waiting[0].id.as_str()), (500, "id 100"));
    for n in 0..4 {
        let id = format!("long {n}");
        let kept = s.keep_if_elsewhere(PEER, &id, edit("x".repeat(400_000)));
        kept.await.unwrap();
    }
    let waiting = s.load_changes(PEER).await.unwrap().waiting;
    assert_eq!(waiting.len(), 2);
}

/// A message and the edit that overtook it: shown as edited from the start.
#[tokio::test]
async fn a_message_arrives_with_what_had_come_for_it() {
    let agent = FakeAgent::default();
    let s = store(&agent, ME);
    let edit = ChangeTo::Edit {
        by: PEER,
        contents: "corrected".into(),
        edited_at: 5.0,
    };
    s.keep_if_elsewhere(PEER, "m", edit).await.unwrap();
    let stored = s.append(PEER, &heard("m", 1.0), None, 6.0).await.unwrap();
    assert_eq!(stored.unwrap().message.content, "corrected");
    assert!(s.load_changes(PEER).await.unwrap().waiting.is_empty());
}
