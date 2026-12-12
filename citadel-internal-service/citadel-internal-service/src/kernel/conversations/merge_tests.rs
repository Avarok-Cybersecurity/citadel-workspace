use crate::kernel::conversations::changes::ChangeTo;
use crate::kernel::conversations::store_mutations::Revision;
use crate::kernel::conversations::two_agents::{heard, said, Agent, ME, PEER};
use citadel_internal_service_types::MessageStatus::{self, *};
use citadel_internal_service_types::{MessagePatch, Reaction, TransferState};

fn reaction(reactor_cid: u64, at: f64, active: bool) -> Reaction {
    let emoji = "👍".to_string();
    Reaction {
        emoji,
        reactor_cid,
        at,
        active,
    }
}

async fn status(agent: &Agent, id: &str, status: MessageStatus) {
    let s = agent.store();
    let set = s.set_status(PEER, id, status, None);
    assert!(set.await.unwrap().is_some(), "the status did not change");
}

#[tokio::test]
async fn what_each_agent_has_is_one_conversation_in_the_order_it_was_said() {
    let (agent, browser) = (Agent::default(), Agent::default());
    agent.has(heard("a", 10.0)).await;
    agent.has(said("c", ME, 30.0, Sent)).await;
    browser.has(heard("b", 20.0)).await;
    browser.has(heard("d", 40.0)).await;
    // Delivered to both: the peer sent it again after the switch.
    browser.has(heard("a", 10.0)).await;
    assert!(agent.takes(&browser, 50.0).await);
    assert_eq!(agent.ids().await, ["a", "b", "c", "d"]);
    let metadata = agent.metadata().await.unwrap();
    assert_eq!(metadata.total_message_count, 4.0);
    assert_eq!(metadata.unread_count, 3.0);
    assert_eq!(metadata.newest_message_timestamp, 40.0);
    assert_eq!(metadata.last_message_index, 40.0);
}

#[tokio::test]
async fn taking_the_same_records_again_changes_nothing() {
    let (agent, browser) = (Agent::default(), Agent::default());
    agent.has(heard("a", 10.0)).await;
    browser.has(heard("b", 20.0)).await;
    assert!(agent.takes(&browser, 50.0).await);
    let once = agent.0 .0.lock().clone();
    assert!(!agent.takes(&browser, 60.0).await);
    assert_eq!(*agent.0 .0.lock(), once);
}

#[tokio::test]
async fn of_two_copies_the_one_further_along_wins_in_each_respect() {
    let (agent, browser) = (Agent::default(), Agent::default());
    let mine = said("m", ME, 10.0, Sent);
    let mut file = heard("f", 11.0);
    file.transfer_state = Some(TransferState::Transferring);
    for one in [&agent, &browser] {
        one.has(mine.clone()).await.has(file.clone()).await;
    }
    status(&browser, "m", Read).await;
    status(&agent, "m", Delivered).await;
    let edit = Revision::Edit {
        contents: "corrected".into(),
        edited_at: 20.0,
    };
    let s = agent.store();
    let revised = s.revise(PEER, "m", ME, edit, 20.0);
    revised.await.unwrap();
    let s = browser.store();
    s.react(PEER, "m", &reaction(PEER, 21.0, true))
        .await
        .unwrap();
    let complete = MessagePatch {
        transfer_state: Some(TransferState::Complete),
        ..MessagePatch::default()
    };
    s.patch(PEER, "f", complete).await.unwrap();

    agent.takes(&browser, 50.0).await;
    let m = agent.one("m").await;
    assert_eq!((m.status, m.content.as_str()), (Read, "corrected"));
    assert_eq!(m.reactions, Some(vec![reaction(PEER, 21.0, true)]));
    let f = agent.one("f").await;
    assert_eq!(f.transfer_state, Some(TransferState::Complete));
    assert_eq!(agent.all().await.len(), 2);
}

#[tokio::test]
async fn a_message_deleted_at_either_agent_does_not_come_back() {
    let (agent, browser) = (Agent::default(), Agent::default());
    for one in [&agent, &browser] {
        one.has(heard("x", 10.0)).await.has(heard("y", 20.0)).await;
        one.has(heard("z", 30.0)).await;
    }
    assert!(agent.store().remove(PEER, "x", 31.0).await.unwrap());
    assert!(browser.store().remove(PEER, "y", 31.0).await.unwrap());
    agent.takes(&browser, 50.0).await;
    assert_eq!(agent.ids().await, ["z"]);
    assert_eq!(agent.metadata().await.unwrap().unread_count, 1.0);
    // Nor when the peer's agent delivers it once more.
    agent.has_at(heard("x", 10.0), 60.0).await;
    assert_eq!(agent.ids().await, ["z"]);
}

#[tokio::test]
async fn a_conversation_cleared_at_either_agent_is_cleared_at_both_up_to_then() {
    for cleared_in_the_browser in [true, false] {
        let (agent, browser) = (Agent::default(), Agent::default());
        agent.has(heard("old at the agent", 10.0)).await;
        browser.has(heard("old in the browser", 11.0)).await;
        let (clears, other) = match cleared_in_the_browser {
            true => (&browser, &agent),
            false => (&agent, &browser),
        };
        clears.store().delete(PEER, 20.0).await.unwrap();
        // Sent before the clear and delivered after it: the person never saw it, so it stays.
        other.has_at(heard("late", 15.0), 25.0).await;
        clears.has(heard("new", 30.0)).await;
        agent.takes(&browser, 50.0).await;
        assert_eq!(agent.ids().await, ["late", "new"]);
        assert!(!agent.takes(&browser, 60.0).await);
    }
}

#[tokio::test]
async fn a_change_for_a_message_the_other_agent_has_is_applied_when_they_meet() {
    let (agent, browser) = (Agent::default(), Agent::default());
    for id in ["edited", "deleted", "not theirs", "reacted"] {
        agent.has(heard(id, 10.0)).await;
    }
    agent.has(said("sent", ME, 11.0, Sent)).await;
    // A receipt that reached the agent for something said in the browser.
    browser.has(said("sent here", ME, 12.0, Sent)).await;
    let read = MessagePatch {
        status: Some(Read),
        ..MessagePatch::default()
    };
    let agents = agent.store();
    agents
        .keep_if_elsewhere(PEER, "sent here", ChangeTo::Patch(read.clone()))
        .await
        .unwrap();
    let s = browser.store();
    let edit = ChangeTo::Edit {
        by: PEER,
        contents: "corrected".into(),
        edited_at: 20.0,
    };
    for (id, change) in [
        ("edited", edit),
        ("deleted", ChangeTo::Delete { by: PEER }),
        ("not theirs", ChangeTo::Delete { by: ME }),
        ("reacted", ChangeTo::React(reaction(PEER, 5.0, true))),
        ("sent", ChangeTo::Patch(read)),
        ("never seen", ChangeTo::Delete { by: PEER }),
    ] {
        s.keep_if_elsewhere(PEER, id, change).await.unwrap();
    }

    assert!(agent.takes(&browser, 50.0).await);
    let ids = agent.ids().await;
    assert_eq!(
        ids,
        ["edited", "not theirs", "reacted", "sent", "sent here"]
    );
    assert_eq!(agent.one("edited").await.content, "corrected");
    assert_eq!(agent.one("sent").await.status, Read);
    assert_eq!(agent.one("sent here").await.status, Read);
    assert!(agent.one("reacted").await.reactions.is_some());
    let waiting = agent.store().load_changes(PEER).await.unwrap().waiting;
    assert_eq!(waiting.len(), 1, "what is still unknown still waits");
    assert!(!agent.takes(&browser, 60.0).await);
}

#[tokio::test]
async fn a_message_read_at_either_agent_is_read() {
    let (agent, browser) = (Agent::default(), Agent::default());
    for one in [&agent, &browser] {
        one.has(heard("both", 10.0)).await;
    }
    browser.has(heard("only here", 20.0)).await;
    browser.store().mark_read(PEER, 21.0).await.unwrap();
    agent.takes(&browser, 50.0).await;
    assert_eq!(agent.metadata().await.unwrap().unread_count, 0.0);
    assert!(agent.all().await.iter().all(|m| m.status == Read));
}
