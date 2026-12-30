//! What is offered instead of taken, and what people can say about an install's updates.

use super::test_manifests::*;
use super::test_support::{ask, workspace};
use super::test_updates::*;
use crate::kernel::command_processor::apps_auto_update::run_due;
use citadel_workspace_types::app_updates::*;
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_protocol::AppsRequest;

#[tokio::test]
async fn a_minor_version_is_offered_until_somebody_takes_it() {
    let kernel = workspace().await;
    let id = install_after_building(&kernel, "1.0.0").await;
    built_with(&kernel, "1.1.0").await;
    run_due(&kernel).await.unwrap();
    assert_eq!(read(&kernel, &id).await.version, "1.0.0");
    let offered = offer(&kernel, "boss").await.expect("offered");
    assert_eq!(
        (offered.version.as_str(), offered.why),
        ("1.1.0", OfferReason::Minor)
    );
    assert!(offered.tell);

    let told = |version: &str| AppUpdatesRequest::Told {
        install_id: id.clone(),
        version: version.to_string(),
    };
    updates(&kernel, "boss", told("1.1.0")).await;
    assert!(!offer(&kernel, "boss").await.expect("still there").tell);
    let made_up = ask(&kernel, "boss", AppsRequest::Updates(told("9.9.9"))).await;
    assert_eq!(refused(&made_up), Some(&AppsRefusal::Unavailable));

    let listing = signed(&Spec::new("1.1.0"), &publisher(1), &wasm(1, 4096));
    let install_id = id.clone();
    ask(
        &kernel,
        "boss",
        AppsRequest::Update {
            install_id,
            listing,
        },
    )
    .await;
    assert_eq!(read(&kernel, &id).await.version, "1.1.0");
    assert_eq!(offer(&kernel, "boss").await, None);
}

#[tokio::test]
async fn a_version_someone_went_back_from_is_not_taken_again_and_the_next_one_is() {
    let kernel = workspace().await;
    let id = install_after_building(&kernel, "1.0.0").await;
    built_with(&kernel, "1.0.1").await;
    run_due(&kernel).await.unwrap();
    let install_id = id.clone();
    ask(&kernel, "boss", AppsRequest::Rollback { install_id }).await;
    assert_eq!(read(&kernel, &id).await.version, "1.0.0");
    let backend = &kernel.domain_operations.backend_tx_manager;
    backend.mark_updates_due("com.acme.kanban").await.unwrap();
    run_due(&kernel).await.unwrap();
    assert_eq!(read(&kernel, &id).await.version, "1.0.0");
    let offered = offer(&kernel, "boss").await.expect("still offered");
    assert_eq!((offered.why, offered.tell), (OfferReason::WentBack, false));

    built_with(&kernel, "1.0.2").await;
    run_due(&kernel).await.unwrap();
    assert_eq!(read(&kernel, &id).await.version, "1.0.2");
}

#[tokio::test]
async fn whoever_may_update_an_install_can_have_it_ask_first() {
    let kernel = workspace().await;
    let id = install_after_building(&kernel, "1.0.0").await;
    let set = |mode| AppUpdatesRequest::SetMode {
        install_id: id.clone(),
        mode,
    };
    for outsider in ["ed", "alice"] {
        let request = AppsRequest::Updates(set(UpdateMode::AskFirst));
        let answer = ask(&kernel, outsider, request).await;
        assert!(refused(&answer).is_some(), "{answer:?}");
        let mine = updates(&kernel, outsider, AppUpdatesRequest::List).await;
        assert_eq!(mine, AppUpdatesResponse::Installs(vec![]));
    }
    updates(&kernel, "boss", set(UpdateMode::AskFirst)).await;
    built_with(&kernel, "1.0.1").await;
    run_due(&kernel).await.unwrap();
    assert_eq!(read(&kernel, &id).await.version, "1.0.0");
    let offered = offer(&kernel, "boss").await.expect("offered");
    assert_eq!((offered.why, offered.tell), (OfferReason::AskFirst, true));
    updates(&kernel, "boss", set(UpdateMode::Automatic)).await;
    run_due(&kernel).await.unwrap();
    assert_eq!(read(&kernel, &id).await.version, "1.0.1");
}
