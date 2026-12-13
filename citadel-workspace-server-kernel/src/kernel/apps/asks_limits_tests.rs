//! How often a member may ask, what an answer records, and what the ask store keeps.

use super::asks::*;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::{
    AppInstall, AppsRefusal, GrantDetails, InstallState, ListingSource,
};
use citadel_workspace_types::apps_social::*;

fn ask(id: &str, by: &str, app: &str, scope: InstallScope, at: u64, state: AskState) -> InstallAsk {
    InstallAsk {
        id: id.into(),
        app_id: app.into(),
        app_name: "Shrink".into(),
        version: "1.0.0".into(),
        scope,
        capabilities: vec![Capability::FilesWrite],
        note: String::new(),
        asked_by: by.into(),
        asked_at_ms: at,
        state,
    }
}

#[test]
fn asks_are_limited_in_rate_count_and_repetition() {
    let eng = InstallScope::NodeTree("eng".into());
    let now = 10 * ASK_AFTER_DECLINE_MS;
    let open = ask(
        "1",
        "teo",
        "shrink",
        eng.clone(),
        now - ASK_INTERVAL_MS,
        AskState::Open,
    );
    assert_eq!(
        ask_limit(std::slice::from_ref(&open), "teo", "shrink", &eng, now),
        Some(AppsRefusal::Limit("already asked".into()))
    );
    assert_eq!(
        ask_limit(std::slice::from_ref(&open), "teo", "poll", &eng, now),
        None
    );
    assert_eq!(
        ask_limit(std::slice::from_ref(&open), "teo", "poll", &eng, now - 1),
        Some(AppsRefusal::Limit("asked a moment ago".into()))
    );
    // Someone else's open ask does not hold this member back.
    assert_eq!(ask_limit(&[open], "jonas", "shrink", &eng, now), None);

    let declined = AskState::Declined {
        by: "mara".into(),
        at_ms: now - 1000,
    };
    let no = ask("2", "teo", "shrink", eng.clone(), now - 2000, declined);
    assert_eq!(
        ask_limit(std::slice::from_ref(&no), "teo", "shrink", &eng, now),
        Some(AppsRefusal::Limit("declined lately".into()))
    );
    assert_eq!(
        ask_limit(&[no], "teo", "shrink", &eng, now + ASK_AFTER_DECLINE_MS),
        None
    );

    let many: Vec<InstallAsk> = (0..MAX_OPEN_ASKS_PER_MEMBER)
        .map(|i| {
            ask(
                &i.to_string(),
                "teo",
                &format!("app{i}"),
                eng.clone(),
                0,
                AskState::Open,
            )
        })
        .collect();
    assert_eq!(
        ask_limit(&many, "teo", "shrink", &eng, now),
        Some(AppsRefusal::Limit("too many open asks".into()))
    );
}

fn install(id: &str, app: &str, scope: InstallScope) -> AppInstall {
    AppInstall {
        id: id.into(),
        app_id: app.into(),
        version: "1.0.0".into(),
        manifest_sha256: String::new(),
        artifact_sha256: String::new(),
        pinned_publisher_key: String::new(),
        scope,
        granted: Default::default(),
        details: GrantDetails {
            host_network_hosts: vec![],
            server_network_hosts: vec![],
            ihttp_routes: vec![],
            ihttp_call_targets: vec![],
            ihttp_p2p_routes: vec![],
            topics: vec![],
        },
        installed_by: "mara".into(),
        installed_at_ms: 0,
        state: InstallState::Active,
        previous: None,
        injected_header_into: vec![],
        source: ListingSource::Upload,
    }
}

#[test]
fn approving_names_the_install_made_as_asked_and_an_answer_is_given_once() {
    let eng = InstallScope::NodeTree("eng".into());
    let open = ask("1", "teo", "shrink", eng.clone(), 0, AskState::Open);
    let approve = AskDecision::Approve {
        install_id: "i1".into(),
    };
    let right = install("i1", "shrink", eng.clone());
    let done = answered(&open, &approve, "mara", 5, Some(&right)).expect("approved");
    assert_eq!(
        done.state,
        AskState::Approved {
            by: "mara".into(),
            at_ms: 5,
            install_id: "i1".into()
        }
    );
    // A second admin answering finds it answered, and is told how.
    assert_eq!(
        answered(&done, &AskDecision::Decline, "jonas", 6, None),
        Err(AppsRefusal::AlreadyAnswered(done.state.clone()))
    );
    // An install of another app, or at another place, is not an approval.
    assert_eq!(
        answered(
            &open,
            &approve,
            "mara",
            5,
            Some(&install("i1", "poll", eng))
        ),
        Err(AppsRefusal::Unavailable)
    );
    assert_eq!(
        answered(
            &open,
            &approve,
            "mara",
            5,
            Some(&install("i1", "shrink", InstallScope::Workspace))
        ),
        Err(AppsRefusal::Unavailable)
    );
    assert_eq!(
        answered(&open, &approve, "mara", 5, None),
        Err(AppsRefusal::Unavailable)
    );
    let no = answered(&open, &AskDecision::Decline, "mara", 7, None).expect("declined");
    assert_eq!(
        no.state,
        AskState::Declined {
            by: "mara".into(),
            at_ms: 7
        }
    );
}

#[test]
fn the_ask_store_drops_answered_asks_before_open_ones() {
    let eng = InstallScope::Workspace;
    let mut asks: Vec<InstallAsk> = vec![ask(
        "old",
        "a",
        "x",
        eng.clone(),
        0,
        AskState::Declined {
            by: "m".into(),
            at_ms: 1,
        },
    )];
    asks.extend(
        (0..MAX_STORED_ASKS - 1)
            .map(|i| ask(&i.to_string(), "a", "x", eng.clone(), 2, AskState::Open)),
    );
    let next = with_ask(asks, ask("new", "a", "x", eng, 3, AskState::Open));
    assert_eq!(next.len(), MAX_STORED_ASKS);
    assert!(next.iter().all(|a| a.id != "old"));
    assert_eq!(next.last().map(|a| a.id.as_str()), Some("new"));
}
