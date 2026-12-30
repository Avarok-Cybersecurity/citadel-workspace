//! A workspace's published page: saving publishes nothing, publishing publishes exactly the saved
//! draft, the internal page never goes with it, each step asks its own permission, and an earlier
//! version comes back in one step.
//!
//! Real: the kernel, its command processor, the role table and the in-memory backend. The outside
//! is `publishing_fixture`'s shelf.

use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_types::publishing::PublishingRequest as Req;
use citadel_workspace_types::publishing::{
    PublishHealth, PublishPlace, PublishRefusal, MAX_KEPT_RELEASES,
};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::{insert_user_with_role, join_root};
use common::publishing_fixture::{
    ask, done, publish, put_out, read, refusal, root, save, workspace, Shelf,
};
use common::roles_fixture::OWNER_ROLE_ID;
use common::workspace_test_utils::create_test_kernel;

#[tokio::test]
async fn saving_publishes_nothing_and_publishing_publishes_the_saved_draft() {
    let (kernel, shelf) = workspace(Shelf::default()).await;
    let saved = done(ask(&kernel, "editor", save("<p>one</p>", None)).await);
    assert_eq!(shelf.html(), None, "a save reached the outside");
    assert_eq!((saved.live, saved.health), (None, PublishHealth::Down));
    let draft = saved.draft.unwrap();
    assert_eq!(draft.by, "editor");

    let out = done(ask(&kernel, "publisher", publish(&draft.hash)).await);
    assert_eq!(shelf.html().as_deref(), Some("<p>one</p>"));
    assert_eq!(shelf.up.lock().unwrap().as_ref().unwrap().0, "/");
    assert_eq!(out.health, PublishHealth::Up);
    assert_eq!(out.live.as_ref(), Some(&out.releases[0].id));
    assert_eq!(out.releases[0].by, "publisher");
    assert_eq!(out.releases[0].draft_hash, draft.hash);
    assert!(matches!(out.place, PublishPlace::At(a) if a.page == "https://acme.example/"));

    done(ask(&kernel, "editor", save("<p>two</p>", Some(&draft.hash))).await);
    assert_eq!(shelf.html().as_deref(), Some("<p>one</p>"));
}

#[tokio::test]
async fn each_step_asks_its_own_permission_and_none_implies_another() {
    let (kernel, shelf) = workspace(Shelf::default()).await;
    let hash = done(ask(&kernel, "editor", save("<p>x</p>", None)).await)
        .draft
        .unwrap()
        .hash;
    let release = done(ask(&kernel, "publisher", publish(&hash)).await)
        .live
        .unwrap();
    let steps = |html: &str| {
        [
            read(),
            save(html, Some(&hash)),
            publish(&hash),
            Req::Restore {
                node_id: root(),
                release_id: release.clone(),
            },
            Req::TakeDown { node_id: root() },
        ]
    };
    // (who, which of the steps above they may take)
    for (actor, may) in [
        ("editor", [true, true, false, false, false]),
        ("publisher", [true, false, true, true, true]),
        ("writer", [false; 5]),
        ("member", [false; 5]),
        ("nobody", [false; 5]),
        ("adam", [true; 5]),
    ] {
        for (step, may) in steps("<p>x</p>").into_iter().zip(may) {
            let shown = format!("{actor}: {step:?}");
            let answer = ask(&kernel, actor, step).await;
            match may {
                true => drop(done(answer)),
                false => assert_eq!(refusal(answer), PublishRefusal::Permission, "{shown}"),
            }
        }
    }
    assert_eq!(shelf.html(), None, "the last step taken was taking it down");
}

#[tokio::test]
async fn the_internal_page_never_goes_out_and_its_editor_cannot_send_it() {
    let (kernel, shelf) = workspace(Shelf::default()).await;
    let marker = "INTERNAL-ONLY-7731";
    let request = WorkspaceProtocolRequest::UpdateNode {
        node_id: root(),
        name: None,
        description: None,
        mdx_content: Some(format!("# {marker}")),
        rules: None,
        chat_enabled: None,
        is_default: None,
        metadata: None,
    };
    let saved = process_command_with_user(&kernel, &request, "writer").await;
    assert!(
        !matches!(saved, Ok(WorkspaceProtocolResponse::Error(_)) | Err(_)),
        "{saved:?}"
    );
    let state = put_out(&kernel, "<p>public</p>").await;
    let placed = format!("{:?}", shelf.up.lock().unwrap());
    assert!(placed.contains("public"));
    assert!(!placed.contains(marker), "{placed}");
    assert!(!format!("{state:?}").contains(marker));
}

#[tokio::test]
async fn an_earlier_version_comes_back_in_one_step_and_the_page_comes_down_in_one() {
    let (kernel, shelf) = workspace(Shelf::default()).await;
    let first = put_out(&kernel, "<p>one</p>").await.live.unwrap();
    let second = put_out(&kernel, "<p>two</p>").await;
    assert_eq!(second.releases.len(), 2);
    let back = Req::Restore {
        node_id: root(),
        release_id: first.clone(),
    };
    let state = done(ask(&kernel, "publisher", back).await);
    assert_eq!(shelf.html().as_deref(), Some("<p>one</p>"));
    assert_eq!(state.live, Some(first.clone()));
    assert_eq!(state.releases, second.releases, "the list keeps both");
    assert!(state.draft.unwrap().content.files[0].text.contains("two"));

    let down = done(ask(&kernel, "publisher", Req::TakeDown { node_id: root() }).await);
    assert_eq!((shelf.html(), down.live), (None, None));
    assert_eq!(down.health, PublishHealth::Down);
    assert_eq!(down.releases.len(), 2);
}

#[tokio::test]
async fn a_draft_saved_by_someone_else_is_neither_overwritten_nor_published_unread() {
    let (kernel, shelf) = workspace(Shelf::default()).await;
    let mine = done(ask(&kernel, "editor", save("<p>mine</p>", None)).await)
        .draft
        .unwrap();
    assert_eq!(
        refusal(ask(&kernel, "olive", save("<p>blind</p>", None)).await),
        PublishRefusal::Changed
    );
    done(ask(&kernel, "olive", save("<p>hers</p>", Some(&mine.hash))).await);
    assert_eq!(
        refusal(ask(&kernel, "publisher", publish(&mine.hash)).await),
        PublishRefusal::Changed
    );
    assert_eq!(shelf.html(), None);
}

#[tokio::test]
async fn a_failure_outside_changes_nothing_here_and_is_not_called_published() {
    let (kernel, shelf) = workspace(Shelf::default()).await;
    let before = put_out(&kernel, "<p>one</p>").await;
    let draft = before.draft.clone().unwrap();
    let next = done(ask(&kernel, "olive", save("<p>two</p>", Some(&draft.hash))).await)
        .draft
        .unwrap();
    *shelf.fails.lock().unwrap() = true;
    for step in [publish(&next.hash), Req::TakeDown { node_id: root() }] {
        assert_eq!(
            refusal(ask(&kernel, "olive", step).await),
            PublishRefusal::Unavailable
        );
    }
    let during = done(ask(&kernel, "olive", read()).await);
    assert_eq!(during.health, PublishHealth::Unknown);
    *shelf.fails.lock().unwrap() = false;
    let after = done(ask(&kernel, "olive", read()).await);
    assert_eq!((after.live, after.releases), (before.live, before.releases));
    assert_eq!(after.health, PublishHealth::Up);
    *shelf.up.lock().unwrap() = None;
    let lost = done(ask(&kernel, "olive", read()).await);
    assert_eq!(lost.health, PublishHealth::Differs);
}

#[tokio::test]
async fn the_newest_versions_are_kept_and_an_older_one_is_gone() {
    let (kernel, _) = workspace(Shelf::default()).await;
    let first = put_out(&kernel, "<p>0</p>").await.live.unwrap();
    let mut state = None;
    for n in 1..=MAX_KEPT_RELEASES {
        state = Some(put_out(&kernel, &format!("<p>{n}</p>")).await);
    }
    let state = state.unwrap();
    assert_eq!(state.releases.len(), MAX_KEPT_RELEASES);
    assert_eq!(state.live.as_ref(), Some(&state.releases[0].id));
    let gone = Req::Restore {
        node_id: root(),
        release_id: first,
    };
    assert_eq!(
        refusal(ask(&kernel, "olive", gone).await),
        PublishRefusal::NotFound
    );
}

#[tokio::test]
async fn a_server_with_no_public_address_keeps_drafts_and_says_so() {
    let hosted = workspace(Shelf {
        no_domain: true,
        ..Shelf::default()
    })
    .await;
    let bare = create_test_kernel().await;
    insert_user_with_role(&bare, "olive", OWNER_ROLE_ID).await;
    join_root(&bare, "olive").await;
    for kernel in [hosted.0, bare] {
        let saved = done(ask(&kernel, "olive", save("<p>x</p>", None)).await);
        assert_eq!(saved.place, PublishPlace::NotSetUp);
        assert_eq!(
            refusal(ask(&kernel, "olive", publish(&saved.draft.unwrap().hash)).await),
            PublishRefusal::NotSetUp
        );
    }
}

#[tokio::test]
async fn another_space_has_no_published_page_yet() {
    let (kernel, _) = workspace(Shelf::default()).await;
    let elsewhere = Req::Read {
        node_id: "some-office".into(),
    };
    // Admin: the permission is held everywhere, so the answer is about the space.
    let answer = refusal(ask(&kernel, "adam", elsewhere).await);
    assert!(
        matches!(
            answer,
            PublishRefusal::NotThisNode | PublishRefusal::Permission
        ),
        "{answer:?}"
    );
}
