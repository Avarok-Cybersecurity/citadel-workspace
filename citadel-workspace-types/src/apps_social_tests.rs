//! The review and ask text limits, and the rating sum.

use crate::apps_social::*;

#[test]
fn a_review_needs_one_to_five_stars_and_bounded_text() {
    assert_eq!(checked_review(5, "  fine  "), Ok("fine".to_string()));
    assert_eq!(checked_review(0, ""), Err(ReviewProblem::Stars));
    assert_eq!(checked_review(6, ""), Err(ReviewProblem::Stars));
    assert_eq!(
        checked_review(3, &"é".repeat(MAX_REVIEW_CHARS)).map(|t| t.chars().count()),
        Ok(MAX_REVIEW_CHARS)
    );
    assert_eq!(
        checked_review(3, &"a".repeat(MAX_REVIEW_CHARS + 1)),
        Err(ReviewProblem::TooLong)
    );
}

#[test]
fn an_ask_note_may_be_empty_and_is_bounded() {
    assert_eq!(checked_note("  "), Some(String::new()));
    assert_eq!(
        checked_note(&"a".repeat(MAX_ASK_NOTE_CHARS)).map(|n| n.len()),
        Some(MAX_ASK_NOTE_CHARS)
    );
    assert_eq!(checked_note(&"a".repeat(MAX_ASK_NOTE_CHARS + 1)), None);
}

#[test]
fn a_rating_counts_and_sums_the_stars() {
    let review = |stars: u8| AppReview {
        app_id: "p".into(),
        author: stars.to_string(),
        stars,
        text: String::new(),
        at_ms: 0,
    };
    assert_eq!(
        rating_of("p", &[review(5), review(2)]),
        AppRating {
            app_id: "p".into(),
            count: 2,
            total_stars: 7
        }
    );
    assert_eq!(
        rating_of("p", &[]),
        AppRating {
            app_id: "p".into(),
            count: 0,
            total_stars: 0
        }
    );
}
