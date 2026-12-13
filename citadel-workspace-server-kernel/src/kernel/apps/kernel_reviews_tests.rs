//! Reviews inside one workspace: only a member an install concerns rates, the author is the
//! session's, and only the author or an apps manager removes one.

use super::test_manifests::*;
use super::test_support::{ask, workspace, Kernel};
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::apps_social::{AppRating, MAX_REVIEW_CHARS, REVIEW_EDIT_INTERVAL_MS};
use serde_json::json;

const APP: &str = "com.acme.kanban";

/// alice's own install of a canvas-only kanban.
async fn alice_has_it() -> Kernel {
    let kernel = workspace().await;
    let (key, bytes) = (publisher(1), wasm(1, 4096));
    let spec = Spec {
        capabilities: json!([{ "cap": "canvas", "why": "Draws", "optional": false }]),
        ..Spec::new("1.0.0")
    };
    upload(&kernel, "alice", &bytes).await;
    let request = install_request(
        &spec,
        &key,
        signed(&spec, &key, &bytes),
        InstallScope::SelfOnly("alice".into()),
        &[Capability::Canvas],
        false,
    );
    assert!(installed(&ask(&kernel, "alice", request).await));
    kernel
}

fn rate(stars: u8, text: &str) -> AppsRequest {
    AppsRequest::RateApp {
        app_id: APP.into(),
        stars,
        text: text.into(),
    }
}

fn listed(answer: AppsResponse) -> (AppRating, usize, bool) {
    match answer {
        AppsResponse::Reviews {
            rating,
            reviews,
            may_review,
            ..
        } => (rating, reviews.len(), may_review),
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn only_a_member_with_the_app_rates_it_and_the_author_is_theirs() {
    let kernel = alice_has_it().await;
    assert_eq!(
        ask(&kernel, "bob", rate(5, "Never used it")).await,
        AppsResponse::Refused(AppsRefusal::Unavailable)
    );
    match ask(&kernel, "alice", rate(5, " Good ")).await {
        AppsResponse::Reviewed { review } => assert_eq!(
            (review.author.as_str(), review.text.as_str()),
            ("alice", "Good")
        ),
        other => panic!("{other:?}"),
    }
    let rating = AppRating {
        app_id: APP.into(),
        count: 1,
        total_stars: 5,
    };
    assert_eq!(
        listed(
            ask(
                &kernel,
                "bob",
                AppsRequest::ListReviews { app_id: APP.into() }
            )
            .await
        ),
        (rating.clone(), 1, false)
    );
    assert_eq!(
        listed(
            ask(
                &kernel,
                "alice",
                AppsRequest::ListReviews { app_id: APP.into() }
            )
            .await
        ),
        (rating.clone(), 1, true)
    );
    assert_eq!(
        ask(&kernel, "bob", AppsRequest::ListRatings).await,
        AppsResponse::Ratings {
            ratings: vec![rating]
        }
    );
}

#[tokio::test]
async fn reviews_are_bounded_and_not_changed_in_a_burst() {
    let kernel = alice_has_it().await;
    assert!(matches!(
        ask(&kernel, "alice", rate(0, "")).await,
        AppsResponse::Refused(AppsRefusal::Limit(_))
    ));
    let long = "a".repeat(MAX_REVIEW_CHARS + 1);
    assert!(matches!(
        ask(&kernel, "alice", rate(4, &long)).await,
        AppsResponse::Refused(AppsRefusal::Limit(_))
    ));
    assert!(matches!(
        ask(&kernel, "alice", rate(4, "")).await,
        AppsResponse::Reviewed { .. }
    ));
    // Well inside REVIEW_EDIT_INTERVAL_MS of the first.
    const { assert!(REVIEW_EDIT_INTERVAL_MS > 1_000) };
    assert_eq!(
        ask(&kernel, "alice", rate(3, "")).await,
        AppsResponse::Refused(AppsRefusal::Limit("changed a moment ago".into()))
    );
    assert_eq!(
        ask(
            &kernel,
            "alice",
            AppsRequest::ListReviews {
                app_id: "a/b".into()
            }
        )
        .await,
        AppsResponse::Refused(AppsRefusal::Unavailable)
    );
}

#[tokio::test]
async fn only_the_author_or_an_apps_manager_removes_a_review() {
    let kernel = alice_has_it().await;
    assert!(matches!(
        ask(&kernel, "alice", rate(2, "Meh")).await,
        AppsResponse::Reviewed { .. }
    ));
    let remove = || AppsRequest::RemoveReview {
        app_id: APP.into(),
        author: "alice".into(),
    };
    assert_eq!(
        ask(&kernel, "bob", remove()).await,
        AppsResponse::Refused(AppsRefusal::Unavailable)
    );
    assert_eq!(
        ask(&kernel, "mgr", remove()).await,
        AppsResponse::ReviewRemoved {
            app_id: APP.into(),
            author: "alice".into()
        }
    );
    assert_eq!(
        ask(&kernel, "bob", AppsRequest::ListRatings).await,
        AppsResponse::Ratings { ratings: vec![] }
    );
    assert_eq!(
        ask(&kernel, "alice", remove()).await,
        AppsResponse::Refused(AppsRefusal::Unavailable)
    );
}
