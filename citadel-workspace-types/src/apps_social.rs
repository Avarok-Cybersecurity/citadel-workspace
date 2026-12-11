//! What members say about apps inside one workspace: ratings and reviews, and asks to install an
//! app a member may not install themselves.
//!
//! A review is written only by a member an install of the app concerns (they made it, or it
//! reaches them), and is read only inside this workspace. An ask names a signed listing, so the
//! app's name and the capabilities asked for are the manifest's, never the asker's words; the
//! server stamps who asked and when, and lands it in the Scratchpad of every member who could
//! install it there (`admin_requests`). Pure: the limits and rules below read and return values;
//! the kernel does the storage.
use crate::apps::{Capability, InstallScope};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Longest review, in characters. A review may be a rating alone.
pub const MAX_REVIEW_CHARS: usize = 1000;
/// How long a member waits before changing their review of one app again.
pub const REVIEW_EDIT_INTERVAL_MS: u64 = 30_000;
/// Most reviews one `ListReviews` answers, newest first.
pub const REVIEW_PAGE: usize = 200;
/// Longest note on an ask, in characters.
pub const MAX_ASK_NOTE_CHARS: usize = 500;
/// Most asks one member has open at once.
pub const MAX_OPEN_ASKS_PER_MEMBER: usize = 5;
/// How long a member waits between asks.
pub const ASK_INTERVAL_MS: u64 = 60_000;
/// How long after a decline the same app may be asked for the same place again.
pub const ASK_AFTER_DECLINE_MS: u64 = 24 * 60 * 60 * 1000;
/// Most asks the workspace keeps; answered ones go first, oldest first.
pub const MAX_STORED_ASKS: usize = 500;

/// One member's rating and review of one app, in this workspace.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AppReview {
    pub app_id: String,
    /// Stamped by the server from the session.
    pub author: String,
    /// 1 to 5.
    pub stars: u8,
    pub text: String,
    #[ts(type = "bigint")]
    pub at_ms: u64,
}

/// How an app is rated in this workspace: `total_stars / count` is its average.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AppRating {
    pub app_id: String,
    pub count: u32,
    pub total_stars: u32,
}

/// Where an ask stands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AskState {
    Open,
    Approved {
        by: String,
        #[ts(type = "bigint")]
        at_ms: u64,
        install_id: String,
    },
    Declined {
        by: String,
        #[ts(type = "bigint")]
        at_ms: u64,
    },
}

/// A member's ask to install an app where they may not install it themselves.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InstallAsk {
    pub id: String,
    pub app_id: String,
    /// The manifest's name and version, read from the signed listing the ask named.
    pub app_name: String,
    pub version: String,
    pub scope: InstallScope,
    /// Every capability the manifest asks for.
    pub capabilities: Vec<Capability>,
    pub note: String,
    /// Stamped by the server from the session.
    pub asked_by: String,
    #[ts(type = "bigint")]
    pub asked_at_ms: u64,
    pub state: AskState,
}

/// What an approver decides.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AskDecision {
    /// The approver installed it (`AppsRequest::Install`) as asked: this is that install.
    Approve {
        install_id: String,
    },
    Decline,
}

/// Why a review is refused before anything is stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewProblem {
    Stars,
    TooLong,
}

/// The review's text as stored, or why it is refused. Surrounding whitespace is not kept.
pub fn checked_review(stars: u8, text: &str) -> Result<String, ReviewProblem> {
    if !(1..=5).contains(&stars) {
        return Err(ReviewProblem::Stars);
    }
    let trimmed = text.trim();
    if trimmed.chars().count() > MAX_REVIEW_CHARS {
        return Err(ReviewProblem::TooLong);
    }
    Ok(trimmed.to_string())
}

/// The ask's note as stored, or `None` when it is too long. It may be empty.
pub fn checked_note(note: &str) -> Option<String> {
    let trimmed = note.trim();
    (trimmed.chars().count() <= MAX_ASK_NOTE_CHARS).then(|| trimmed.to_string())
}

/// `reviews`' rating for `app_id`.
pub fn rating_of(app_id: &str, reviews: &[AppReview]) -> AppRating {
    AppRating {
        app_id: app_id.to_string(),
        count: u32::try_from(reviews.len()).unwrap_or(u32::MAX),
        total_stars: reviews.iter().map(|r| u32::from(r.stars)).sum(),
    }
}

/// `asks` with `ask` added, holding at most `MAX_STORED_ASKS`: answered asks are dropped first,
/// oldest first; open asks only when nothing answered is left.
pub fn with_ask(mut asks: Vec<InstallAsk>, ask: InstallAsk) -> Vec<InstallAsk> {
    asks.push(ask);
    while asks.len() > MAX_STORED_ASKS {
        let drop = asks
            .iter()
            .position(|a| a.state != AskState::Open)
            .unwrap_or(0);
        asks.remove(drop);
    }
    asks
}
