//! Who published a workspace's page, put an earlier version back or took it down, and when: kept
//! with the change itself, shown to whoever may see the page's draft, and never written for a
//! change that did not happen.

use citadel_workspace_types::publishing::{
    PublishAction, PublishEvent, PublishRefusal, PublishingRequest as Req, MAX_PUBLISH_EVENTS,
};
use common::publishing_fixture::{
    ask, done, publish, put_out, read, refusal, root, save, workspace, Shelf,
};

fn put_back(release_id: &str) -> Req {
    Req::Restore {
        node_id: root(),
        release_id: release_id.to_string(),
    }
}

fn down() -> Req {
    Req::TakeDown { node_id: root() }
}

/// Each event as (what, who, the release's id).
fn told(history: &[PublishEvent]) -> Vec<(PublishAction, &str, Option<&str>)> {
    history
        .iter()
        .map(|e| {
            assert!(e.at > 1_700_000_000, "{e:?}");
            (
                e.action,
                e.by.as_str(),
                e.release.as_ref().map(|r| r.id.as_str()),
            )
        })
        .collect()
}

#[tokio::test]
async fn each_change_names_its_person_and_its_version_newest_first() {
    let (kernel, _) = workspace(Shelf::default()).await;
    let one = put_out(&kernel, "<p>one</p>").await.live.unwrap();
    let two = put_out(&kernel, "<p>two</p>").await.live.unwrap();
    done(ask(&kernel, "publisher", put_back(&one)).await);
    done(ask(&kernel, "adam", down()).await);
    let after = done(ask(&kernel, "publisher", put_back(&two)).await);
    use PublishAction::{Published, PutBack, TakenDown};
    let expected = [
        (PutBack, "publisher", Some(two.as_str())),
        (TakenDown, "adam", Some(one.as_str())),
        (PutBack, "publisher", Some(one.as_str())),
        (Published, "olive", Some(two.as_str())),
        (Published, "olive", Some(one.as_str())),
    ];
    assert_eq!(told(&after.history), expected);
    // Kept, not only answered; and seen by whoever may see the draft.
    let seen = done(ask(&kernel, "editor", read()).await);
    assert_eq!(seen.history, after.history);
}

#[tokio::test]
async fn what_did_not_happen_is_not_written() {
    let (kernel, shelf) = workspace(Shelf::default()).await;
    let before = put_out(&kernel, "<p>one</p>").await;
    let live = before.live.clone().unwrap();
    assert_eq!(
        refusal(ask(&kernel, "editor", down()).await),
        PublishRefusal::Permission
    );
    assert_eq!(
        refusal(ask(&kernel, "olive", put_back("no-such-version")).await),
        PublishRefusal::NotFound
    );
    *shelf.fails.lock().unwrap() = true;
    let hash = before.draft.as_ref().unwrap().hash.clone();
    for step in [down(), put_back(&live), publish(&hash)] {
        assert_eq!(
            refusal(ask(&kernel, "olive", step).await),
            PublishRefusal::Unavailable
        );
    }
    *shelf.fails.lock().unwrap() = false;
    done(ask(&kernel, "olive", save("<p>two</p>", Some(&hash))).await);
    let after = done(ask(&kernel, "olive", read()).await);
    assert_eq!(after.history, before.history);
}

#[tokio::test]
async fn the_latest_changes_are_kept_and_no_more() {
    let (kernel, _) = workspace(Shelf::default()).await;
    let live = put_out(&kernel, "<p>one</p>").await.live.unwrap();
    let mut last = None;
    for _ in 0..=MAX_PUBLISH_EVENTS / 2 {
        done(ask(&kernel, "publisher", down()).await);
        last = Some(done(ask(&kernel, "publisher", put_back(&live)).await));
    }
    let history = last.unwrap().history;
    assert_eq!(history.len(), MAX_PUBLISH_EVENTS);
    assert_eq!(history[0].action, PublishAction::PutBack);
    assert!(history.iter().all(|e| e.action != PublishAction::Published));
}
