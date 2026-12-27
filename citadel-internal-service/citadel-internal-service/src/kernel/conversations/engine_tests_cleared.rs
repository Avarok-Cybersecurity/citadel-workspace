//! What a cleared conversation takes in: what the person has not had, and nothing they cleared.

use super::changes::ChangeTo;
use super::engine::{store, Engine};
use super::engine_fake::{chat, from_peer, FakeAgent, ME, PEER};
use super::kv::{ConversationKv, MemoryKv};
use super::store::{scoped, Store};
use super::two_agents::{heard, Agent};
use citadel_internal_service_types::{MessagePatch, MessageStatus};

async fn ids(agent: &FakeAgent) -> Vec<String> {
    let page = store(agent, ME).load_page(PEER, 0).await.unwrap();
    let messages = page.into_iter().flat_map(|page| page.messages);
    messages.map(|m| m.id).collect()
}

/// `id` as it comes from the peer, acknowledged whatever becomes of it.
async fn comes(engine: &Engine, agent: &FakeAgent, id: &str) {
    assert!(engine.delivered(agent, from_peer(chat(id, "hello"))).await);
}

#[tokio::test]
async fn a_message_sent_again_after_a_clear_is_acknowledged_and_not_shown() {
    let (agent, engine) = (FakeAgent::with_window(), Engine::default());
    for id in ["m1", "m2"] {
        comes(&engine, &agent, id).await;
    }
    assert!(store(&agent, ME).delete(PEER, 10.0).await.unwrap());
    let (notices, events) = (agent.notices.lock().len(), agent.events().len());
    comes(&engine, &agent, "m1").await;
    assert!(ids(&agent).await.is_empty(), "a cleared message is back");
    assert_eq!(agent.notices.lock().len(), notices);
    assert_eq!(agent.events().len(), events);
}

#[tokio::test]
async fn a_message_that_first_arrives_after_a_clear_is_shown() {
    let (agent, engine) = (FakeAgent::with_window(), Engine::default());
    comes(&engine, &agent, "m1").await;
    store(&agent, ME).delete(PEER, 10.0).await.unwrap();
    // Written before the clear: its own time is 5.
    comes(&engine, &agent, "late").await;
    assert_eq!(ids(&agent).await, ["late"]);
}

#[tokio::test]
async fn what_was_deleted_before_a_clear_stays_deleted_and_a_change_still_finds_its_message() {
    let here = Agent::default();
    here.has(heard("x", 10.0)).await.has(heard("y", 20.0)).await;
    let s = here.store();
    assert!(s.remove(PEER, "x", 21.0).await.unwrap());
    let change = ChangeTo::Delete { by: PEER };
    s.keep_if_elsewhere(PEER, "not here yet", change)
        .await
        .unwrap();
    assert!(s.delete(PEER, 30.0).await.unwrap());
    for id in ["x", "y", "not here yet", "new"] {
        here.has_at(heard(id, 25.0), 40.0).await;
    }
    assert_eq!(here.ids().await, ["new"]);
    // Cleared once more: what the first clear removed is still known.
    assert!(s.delete(PEER, 50.0).await.unwrap());
    here.has_at(heard("y", 20.0), 60.0).await;
    here.has_at(heard("new", 25.0), 60.0).await;
    assert!(here.ids().await.is_empty());
}

#[tokio::test]
async fn a_clear_leaves_no_text_or_picture_of_a_change_that_waited() {
    let here = Agent::default();
    here.has(heard("x", 10.0)).await;
    let s = here.store();
    let edit = |contents: &str, edited_at| ChangeTo::Edit {
        by: PEER,
        contents: contents.into(),
        edited_at,
    };
    let picture = MessagePatch {
        status: Some(MessageStatus::Read),
        file_thumbnail: Some("a small picture".into()),
        virtual_path: Some("/a name".into()),
        ..MessagePatch::default()
    };
    for (id, change) in [
        ("edited", edit("secret words", 11.0)),
        ("pictured", ChangeTo::Patch(picture)),
    ] {
        s.keep_if_elsewhere(PEER, id, change).await.unwrap();
    }
    assert!(s.delete(PEER, 20.0).await.unwrap());
    let kept = here.0.get(&s.changes_key(PEER)).await.unwrap().unwrap();
    let kept = String::from_utf8(kept).unwrap();
    for gone in ["secret words", "a small picture", "/a name", "text of x"] {
        assert!(!kept.contains(gone), "{gone:?} is in {kept}");
    }
    // The receipt is still there, and an edit that comes after the clear waits as any does.
    let after = edit("after the clear", 30.0);
    s.keep_if_elsewhere(PEER, "edited", after).await.unwrap();
    here.has_at(heard("edited", 5.0), 40.0).await;
    here.has_at(heard("pictured", 6.0), 40.0).await;
    assert_eq!(here.one("edited").await.content, "after the clear");
    assert_eq!(here.one("pictured").await.status, MessageStatus::Read);
}

#[tokio::test]
async fn a_message_cleared_at_one_agent_and_sent_again_to_the_other_is_gone_from_both() {
    for cleared_in_the_browser in [true, false] {
        let (agent, browser) = (Agent::default(), Agent::default());
        let (clears, other) = match cleared_in_the_browser {
            true => (&browser, &agent),
            false => (&agent, &browser),
        };
        clears.has(heard("x", 10.0)).await;
        clears.store().delete(PEER, 20.0).await.unwrap();
        other.has_at(heard("x", 10.0), 25.0).await;
        other.has_at(heard("z", 15.0), 25.0).await;
        assert!(agent.takes(&browser, 50.0).await);
        assert_eq!(agent.ids().await, ["z"]);
        assert!(!agent.takes(&browser, 60.0).await);
    }
}

/// The clear was made where the message is not: its id is learned when the two meet.
#[tokio::test]
async fn a_message_only_the_other_agent_had_when_it_was_cleared_stays_gone() {
    for cleared_in_the_browser in [true, false] {
        let (agent, browser) = (Agent::default(), Agent::default());
        let (clears, other) = match cleared_in_the_browser {
            true => (&browser, &agent),
            false => (&agent, &browser),
        };
        other.has(heard("x", 10.0)).await;
        clears.store().delete(PEER, 20.0).await.unwrap();
        agent.takes(&browser, 50.0).await;
        assert!(agent.ids().await.is_empty());
        agent.has_at(heard("x", 10.0), 60.0).await;
        assert!(agent.ids().await.is_empty(), "a cleared message is back");
        assert!(!agent.takes(&browser, 70.0).await);
    }
}

#[tokio::test]
async fn a_page_that_cannot_be_read_is_cleared_too() {
    let kv = MemoryKv::default();
    let s = Store { kv: &kv, own: ME };
    s.append(PEER, &heard("x", 10.0), None, 10.0).await.unwrap();
    let page = format!("{}_0", scoped(ME, PEER));
    kv.set(&page, b"torn".to_vec()).await.unwrap();
    assert!(s.delete(PEER, 20.0).await.unwrap());
    assert_eq!(kv.get(&page).await.unwrap(), None);
}

#[tokio::test]
async fn a_clear_goes_through_where_the_record_of_changes_cannot_be_read() {
    let here = Agent::default();
    here.has(heard("x", 10.0)).await;
    let s = here.store();
    here.0
        .set(&s.changes_key(PEER), b"torn".to_vec())
        .await
        .unwrap();
    assert!(s.delete(PEER, 20.0).await.unwrap());
    for id in ["x", "new"] {
        here.has_at(heard(id, 15.0), 30.0).await;
    }
    assert_eq!(here.ids().await, ["new"]);
}

/// A clear in this copy, and one that reaches this copy from the other agent's.
#[tokio::test]
async fn an_id_as_long_as_a_peer_likes_is_cleared_and_not_kept() {
    let (kept, too_long) = ("k".repeat(64), "l".repeat(65));
    let [here, there] = [Agent::default(), Agent::default()];
    for agent in [&here, &there] {
        agent.has(heard(&kept, 10.0)).await;
        agent.has(heard(&too_long, 11.0)).await;
    }
    assert!(here.store().delete(PEER, 20.0).await.unwrap());
    there.takes(&here, 30.0).await;
    for agent in [&here, &there] {
        assert!(agent.ids().await.is_empty());
        let changes = agent.store().load_changes(PEER).await.unwrap();
        assert_eq!(Vec::from_iter(&changes.deleted), [&kept]);
    }
}
