//! Reviews of apps inside one workspace (`citadel_workspace_types::apps_social`): one per member
//! per app, changed at most every `REVIEW_EDIT_INTERVAL_MS`, removed by its author or an apps
//! manager. Pure: the handler decides who may review (an install of the app concerns them).

use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_social::{
    checked_review, AppReview, ReviewProblem, MAX_REVIEW_CHARS, REVIEW_EDIT_INTERVAL_MS,
    REVIEW_PAGE,
};

/// The longest app id a review is kept under: as a scope id (`MAX_SCOPE_ID_BYTES`).
pub const MAX_REVIEWED_APP_ID_BYTES: usize = 128;

/// Whether `app_id` can name a review record: printable ASCII without `/`, not empty, bounded.
pub fn reviewable_app_id(app_id: &str) -> bool {
    !app_id.is_empty()
        && app_id.len() <= MAX_REVIEWED_APP_ID_BYTES
        && app_id.bytes().all(|b| b.is_ascii_graphic() && b != b'/')
}

/// `reviews` with `author`'s review of `app_id` set to `stars` and `text` at `now`.
pub fn with_review(
    reviews: Vec<AppReview>,
    app_id: &str,
    author: &str,
    stars: u8,
    text: &str,
    now: u64,
) -> Result<(Vec<AppReview>, AppReview), AppsRefusal> {
    let text = checked_review(stars, text).map_err(|problem| match problem {
        ReviewProblem::Stars => AppsRefusal::Limit("stars are 1 to 5".to_string()),
        ReviewProblem::TooLong => {
            AppsRefusal::Limit(format!("a review is at most {MAX_REVIEW_CHARS} characters"))
        }
    })?;
    if let Some(previous) = reviews.iter().find(|r| r.author == author) {
        if now.saturating_sub(previous.at_ms) < REVIEW_EDIT_INTERVAL_MS {
            return Err(AppsRefusal::Limit("changed a moment ago".to_string()));
        }
    }
    let review = AppReview {
        app_id: app_id.to_string(),
        author: author.to_string(),
        stars,
        text,
        at_ms: now,
    };
    let mut kept: Vec<AppReview> = reviews.into_iter().filter(|r| r.author != author).collect();
    kept.push(review.clone());
    Ok((kept, review))
}

/// Whether `caller` may remove `author`'s review.
pub fn may_remove(author: &str, caller: &str, manager: bool) -> bool {
    manager || author == caller
}

/// The page `ListReviews` answers: newest first, at most `REVIEW_PAGE`.
pub fn newest_page(mut reviews: Vec<AppReview>) -> Vec<AppReview> {
    reviews.sort_by(|a, b| b.at_ms.cmp(&a.at_ms).then_with(|| a.author.cmp(&b.author)));
    reviews.truncate(REVIEW_PAGE);
    reviews
}
