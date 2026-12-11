//! Asking for an app one may not install: the server reads the app from its signed listing, lands
//! the ask in the Scratchpad inbox of exactly those who could install it there, lets one of them
//! answer once, and tells the asker the same way.

use super::test_manifests::*;
use super::test_support::{ask, workspace, Kernel};
use crate::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_types::admin_requests::{
    AdminRequestEntry, AdminRequestsRequest, AdminRequestsResponse,
};
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_protocol::{AppsRequest, ListingOffer};
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::apps_social::{AskDecision, AskState, InstallAsk, MAX_ASK_NOTE_CHARS};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};

/// The kanban (canvas, nodes.read, optional storage.user), its offer, and its artifact uploaded.
async fn kanban(kernel: &Kernel) -> (Spec, ListingOffer) {
    let (key, bytes) = (publisher(1), wasm(1, 4096));
    let spec = Spec::new("1.0.0");
    upload(kernel, "mgr", &bytes).await;
    let offer = signed(&spec, &key, &bytes);
    (spec, offer)
}

async fn inbox(kernel: &Kernel, user: &str) -> Vec<AdminRequestEntry> {
    let request = WorkspaceProtocolRequest::AdminRequests(AdminRequestsRequest::Take);
    match process_command_with_user(kernel, &request, user).await {
        Ok(WorkspaceProtocolResponse::AdminRequests(AdminRequestsResponse::Pending {
            entries,
        })) => entries,
        other => panic!("{other:?}"),
    }
}

fn ask_to(listing: &ListingOffer, scope: InstallScope, note: &str) -> AppsRequest {
    AppsRequest::AskToInstall {
        listing: listing.clone(),
        scope,
        note: note.to_string(),
    }
}

fn sent(answer: AppsResponse) -> (InstallAsk, u32) {
    match answer {
        AppsResponse::AskSent { ask, approvers } => (ask, approvers),
        other => panic!("{other:?}"),
    }
}

fn asks(answer: AppsResponse) -> (Vec<InstallAsk>, Vec<InstallAsk>) {
    match answer {
        AppsResponse::InstallAsks { mine, to_answer } => (mine, to_answer),
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn an_ask_reaches_only_those_who_could_install_it_and_carries_the_manifests_facts() {
    let kernel = workspace().await;
    let (_, offer) = kanban(&kernel).await;
    let office = InstallScope::NodeTree("office".into());
    let (made, approvers) = sent(
        ask(
            &kernel,
            "alice",
            ask_to(&offer, office.clone(), " For the board "),
        )
        .await,
    );
    assert_eq!(
        (
            made.asked_by.as_str(),
            made.app_name.as_str(),
            made.note.as_str()
        ),
        ("alice", "Kanban", "For the board")
    );
    assert_eq!(
        made.capabilities,
        vec![
            Capability::Canvas,
            Capability::NodesRead,
            Capability::StorageUser
        ]
    );
    assert_eq!(made.state, AskState::Open);
    // boss (admin) and mgr hold every permission it asks for; inst cannot grant storage.
    assert_eq!(approvers, 2);
    let landed = inbox(&kernel, "mgr").await;
    assert_eq!(landed.len(), 1);
    assert_eq!(landed[0].from_user, "alice");
    assert_eq!(landed[0].notice.as_ref(), Some(&made));
    for nobody in ["inst", "bob", "alice"] {
        assert!(inbox(&kernel, nobody).await.is_empty(), "{nobody}");
    }
    // Asking again while it is open is refused, not repeated.
    assert_eq!(
        ask(&kernel, "alice", ask_to(&offer, office, "")).await,
        AppsResponse::Refused(AppsRefusal::Limit("already asked".into()))
    );
    let (mine, _) = asks(ask(&kernel, "alice", AppsRequest::ListInstallAsks).await);
    assert_eq!(mine, vec![made.clone()]);
    assert_eq!(
        asks(ask(&kernel, "mgr", AppsRequest::ListInstallAsks).await).1,
        vec![made.clone()]
    );
    assert!(
        asks(ask(&kernel, "bob", AppsRequest::ListInstallAsks).await)
            .1
            .is_empty()
    );
}

#[tokio::test]
async fn one_approver_answers_once_and_the_asker_hears_back_in_their_inbox() {
    let kernel = workspace().await;
    let (spec, offer) = kanban(&kernel).await;
    let office = InstallScope::NodeTree("office".into());
    let (made, _) = sent(ask(&kernel, "alice", ask_to(&offer, office.clone(), "")).await);
    let answer = |id: &str| AppsRequest::AnswerInstallAsk {
        ask_id: made.id.clone(),
        decision: AskDecision::Approve {
            install_id: id.into(),
        },
    };
    // Someone who could not install it cannot answer it, whatever they name.
    for outsider in ["inst", "bob", "alice"] {
        assert_eq!(
            ask(&kernel, outsider, answer("x")).await,
            AppsResponse::Refused(AppsRefusal::Unavailable),
            "{outsider}"
        );
    }
    let caps = [
        Capability::Canvas,
        Capability::NodesRead,
        Capability::StorageUser,
    ];
    let installed = match ask(
        &kernel,
        "mgr",
        install_request(&spec, &publisher(1), offer, office, &caps, false),
    )
    .await
    {
        AppsResponse::Installed { install } => install,
        other => panic!("{other:?}"),
    };
    let done = match ask(&kernel, "mgr", answer(&installed.id)).await {
        AppsResponse::AskAnswered { ask } => ask,
        other => panic!("{other:?}"),
    };
    assert!(
        matches!(&done.state, AskState::Approved { by, install_id, .. } if by == "mgr" && install_id == &installed.id)
    );
    let heard = inbox(&kernel, "alice").await;
    assert_eq!((heard.len(), heard[0].from_user.as_str()), (1, "mgr"));
    assert_eq!(heard[0].notice.as_ref(), Some(&done));
    // The second admin sees it answered, and an answer of theirs is refused with how it went.
    assert_eq!(
        asks(ask(&kernel, "boss", AppsRequest::ListInstallAsks).await).1,
        vec![done.clone()]
    );
    let decline = AppsRequest::AnswerInstallAsk {
        ask_id: made.id.clone(),
        decision: AskDecision::Decline,
    };
    assert_eq!(
        ask(&kernel, "boss", decline).await,
        AppsResponse::Refused(AppsRefusal::AlreadyAnswered(done.state))
    );
}

#[tokio::test]
async fn asks_with_nobody_to_answer_or_no_place_or_a_long_note_are_refused() {
    let kernel = workspace().await;
    let (_, offer) = kanban(&kernel).await;
    // bob holds no install permission, so nobody in alice and bob's chat could install it there.
    let chat = InstallScope::PeerChat {
        members: vec!["alice".into(), "bob".into()],
    };
    assert_eq!(
        ask(&kernel, "alice", ask_to(&offer, chat, "")).await,
        AppsResponse::Refused(AppsRefusal::NobodyCanApprove)
    );
    let not_in_it = InstallScope::PeerChat {
        members: vec!["mgr".into(), "bob".into()],
    };
    assert_eq!(
        ask(&kernel, "alice", ask_to(&offer, not_in_it, "")).await,
        AppsResponse::Refused(AppsRefusal::ScopeNotSupported)
    );
    // carol cannot see the office, so she cannot ask for it there.
    assert_eq!(
        ask(
            &kernel,
            "carol",
            ask_to(&offer, InstallScope::Node("office".into()), "")
        )
        .await,
        AppsResponse::Refused(AppsRefusal::Unavailable)
    );
    let long = "a".repeat(MAX_ASK_NOTE_CHARS + 1);
    assert!(matches!(
        ask(
            &kernel,
            "alice",
            ask_to(&offer, InstallScope::Workspace, &long)
        )
        .await,
        AppsResponse::Refused(AppsRefusal::Limit(_))
    ));
    assert!(inbox(&kernel, "mgr").await.is_empty());
}
