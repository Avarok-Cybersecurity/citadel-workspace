//! The apps requests about what members say: asks to install (`apps_asks`) and reviews
//! (`apps_reviews`), dispatched here so `apps.rs` routes them with one arm.

use super::apps::{refuse, Answer, Caller};
use super::apps_asks::{answer_ask, ask_to_install, list_asks};
use super::apps_reviews::{list, rate, ratings, remove};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_protocol::AppsRequest;

pub(super) async fn respond<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    request: &AppsRequest,
) -> Answer {
    match request {
        AppsRequest::AskToInstall {
            listing,
            scope,
            note,
        } => ask_to_install(kernel, caller, listing, scope, note).await,
        AppsRequest::ListInstallAsks => list_asks(kernel, caller).await,
        AppsRequest::AnswerInstallAsk { ask_id, decision } => {
            answer_ask(kernel, caller, ask_id, decision).await
        }
        AppsRequest::RateApp {
            app_id,
            stars,
            text,
        } => rate(kernel, caller, app_id, *stars, text).await,
        AppsRequest::ListReviews { app_id } => list(kernel, caller, app_id).await,
        AppsRequest::RemoveReview { app_id, author } => {
            remove(kernel, caller, app_id, author).await
        }
        AppsRequest::ListRatings => ratings(kernel, caller).await,
        // Every other request is routed by apps.rs, never here.
        _ => refuse(AppsRefusal::Unavailable),
    }
}
