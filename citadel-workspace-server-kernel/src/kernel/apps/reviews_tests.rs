//! One review per member per app, bounded, changed at most every interval, removed by its author
//! or an apps manager.

use super::reviews::*;
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_social::*;

#[test]
fn a_review_replaces_the_authors_own_and_keeps_others() {
    let (once, first) = with_review(
        Vec::new(),
        "poll",
        "noor",
        5,
        "  Votes land in the chat. ",
        1_000,
    )
    .expect("first");
    assert_eq!(first.text, "Votes land in the chat.");
    let (twice, _) = with_review(once, "poll", "jonas", 4, "", 2_000).expect("second author");
    let later = 1_000 + REVIEW_EDIT_INTERVAL_MS;
    let (changed, mine) =
        with_review(twice, "poll", "noor", 3, "Changed my mind", later).expect("edit");
    assert_eq!(changed.len(), 2);
    assert_eq!(mine.stars, 3);
    assert_eq!(
        rating_of("poll", &changed),
        AppRating {
            app_id: "poll".into(),
            count: 2,
            total_stars: 7
        }
    );
}

#[test]
fn stars_length_and_edit_rate_are_bounded() {
    assert_eq!(
        with_review(Vec::new(), "p", "a", 0, "", 1).map(|_| ()),
        Err(AppsRefusal::Limit("stars are 1 to 5".into()))
    );
    assert_eq!(
        with_review(Vec::new(), "p", "a", 6, "", 1).map(|_| ()),
        Err(AppsRefusal::Limit("stars are 1 to 5".into()))
    );
    let long = "a".repeat(MAX_REVIEW_CHARS + 1);
    assert!(matches!(
        with_review(Vec::new(), "p", "a", 4, &long, 1),
        Err(AppsRefusal::Limit(_))
    ));
    assert!(with_review(Vec::new(), "p", "a", 4, &"a".repeat(MAX_REVIEW_CHARS), 1).is_ok());
    let (one, _) = with_review(Vec::new(), "p", "a", 4, "", 1).expect("first");
    assert_eq!(
        with_review(one, "p", "a", 5, "", REVIEW_EDIT_INTERVAL_MS).map(|_| ()),
        Err(AppsRefusal::Limit("changed a moment ago".into()))
    );
}

#[test]
fn only_the_author_or_a_manager_removes_a_review() {
    assert!(may_remove("noor", "noor", false));
    assert!(may_remove("noor", "mara", true));
    assert!(!may_remove("noor", "teo", false));
}

#[test]
fn reviews_are_kept_under_bounded_printable_app_ids_and_listed_newest_first() {
    assert!(reviewable_app_id("dev.citadel.poll"));
    assert!(!reviewable_app_id(""));
    assert!(!reviewable_app_id("a/b"));
    assert!(!reviewable_app_id(
        &"a".repeat(MAX_REVIEWED_APP_ID_BYTES + 1)
    ));
    let at = |author: &str, ms: u64| AppReview {
        app_id: "p".into(),
        author: author.into(),
        stars: 4,
        text: String::new(),
        at_ms: ms,
    };
    let page = newest_page(vec![at("a", 1), at("b", 3), at("c", 2)]);
    assert_eq!(
        page.iter().map(|r| r.author.as_str()).collect::<Vec<_>>(),
        ["b", "c", "a"]
    );
    assert_eq!(
        newest_page(
            (0..REVIEW_PAGE as u64 + 5)
                .map(|i| at(&i.to_string(), i))
                .collect()
        )
        .len(),
        REVIEW_PAGE
    );
}
