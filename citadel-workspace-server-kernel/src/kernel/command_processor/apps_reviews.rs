//! `RateApp`, `ListReviews`, `RemoveReview`, `ListRatings`: this workspace's reviews of apps
//! (`kernel::apps::reviews`). A member reviews an app an install of which concerns them (they
//! made it, or it reaches them). An app in this workspace's registry whose audience leaves the
//! caller out has no reviews to them, as it has no listing.

use super::apps::{finish, Answer, Caller, Halt, Step};
use super::apps_member::{concerns, facts_for, is_manager};
use super::apps_offer::admitted;
use crate::kernel::apps::reviews::{may_remove, newest_page, reviewable_app_id, with_review};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::apps_social_store::SOCIAL_LOCK;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::apps_install::{AppInstall, AppsRefusal};
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::apps_social::rating_of;

/// `app_id` names a review record, and its registry entry (if any) admits the caller.
async fn readable<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    app_id: &str,
) -> Step<()> {
    if !reviewable_app_id(app_id) {
        return Err(AppsRefusal::Unavailable.into());
    }
    let backend = &kernel.domain_operations.backend_tx_manager;
    if let Some(entry) = backend.registry_entry(app_id).await? {
        if !admitted(kernel, caller, &entry).await? {
            return Err(AppsRefusal::Unavailable.into());
        }
    }
    Ok(())
}

/// Whether an install of `app_id` concerns the caller.
async fn may_review<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    app_id: &str,
) -> Step<bool> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let installs: Vec<AppInstall> = backend
        .all_app_installs()
        .await?
        .into_iter()
        .filter(|i| i.app_id == app_id)
        .collect();
    let facts = facts_for(kernel, caller, &installs).await?;
    Ok(installs.iter().any(|i| concerns(i, caller, &facts)))
}

pub(super) async fn rate<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    app_id: &str,
    stars: u8,
    text: &str,
) -> Answer {
    let step = async {
        readable(kernel, caller, app_id).await?;
        if !may_review(kernel, caller, app_id).await? {
            return Err(AppsRefusal::Unavailable.into());
        }
        let backend = &kernel.domain_operations.backend_tx_manager;
        let _guard = SOCIAL_LOCK.lock().await;
        let reviews = backend.app_reviews(app_id).await?;
        let (kept, review) = with_review(reviews, app_id, caller.user, stars, text, caller.now)?;
        backend.save_app_reviews(app_id, &kept).await?;
        Ok(AppsResponse::Reviewed { review })
    };
    finish(step.await)
}

pub(super) async fn list<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    app_id: &str,
) -> Answer {
    let step = async {
        readable(kernel, caller, app_id).await?;
        let reviews = kernel
            .domain_operations
            .backend_tx_manager
            .app_reviews(app_id)
            .await?;
        Ok(AppsResponse::Reviews {
            app_id: app_id.to_string(),
            rating: rating_of(app_id, &reviews),
            reviews: newest_page(reviews),
            may_review: may_review(kernel, caller, app_id).await?,
        })
    };
    finish(step.await)
}

pub(super) async fn remove<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    app_id: &str,
    author: &str,
) -> Answer {
    let step = async {
        readable(kernel, caller, app_id).await?;
        if !may_remove(author, caller.user, is_manager(kernel, caller).await?) {
            return Err(AppsRefusal::Unavailable.into());
        }
        let backend = &kernel.domain_operations.backend_tx_manager;
        let _guard = SOCIAL_LOCK.lock().await;
        let reviews = backend.app_reviews(app_id).await?;
        if !reviews.iter().any(|r| r.author == author) {
            return Err(AppsRefusal::Unavailable.into());
        }
        let kept: Vec<_> = reviews.into_iter().filter(|r| r.author != author).collect();
        backend.save_app_reviews(app_id, &kept).await?;
        Ok(AppsResponse::ReviewRemoved {
            app_id: app_id.to_string(),
            author: author.to_string(),
        })
    };
    finish(step.await)
}

/// Every reviewed app's rating, but those in this workspace's registry the caller may not see.
pub(super) async fn ratings<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
) -> Answer {
    let step = async {
        let backend = &kernel.domain_operations.backend_tx_manager;
        let mut ratings = Vec::new();
        for app_id in backend.reviewed_apps().await? {
            match readable(kernel, caller, &app_id).await {
                Ok(()) => {}
                Err(Halt::Refused(_)) => continue,
                Err(failed) => return Err(failed),
            }
            ratings.push(rating_of(&app_id, &backend.app_reviews(&app_id).await?));
        }
        Ok(AppsResponse::Ratings { ratings })
    };
    finish(step.await)
}
