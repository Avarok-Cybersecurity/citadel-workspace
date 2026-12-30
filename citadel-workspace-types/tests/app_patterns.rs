//! Patterns match whole grants, in time linear in the grant whatever the pattern.

use citadel_workspace_types::app_grant::AppGrant;
use citadel_workspace_types::app_pattern::{GrantPattern, PatternFault, MAX_PATTERN_BYTES};
use std::time::{Duration, Instant};

fn matching(pattern: &str, grants: &[&str]) -> Vec<String> {
    let pattern = GrantPattern::compile(pattern).expect(pattern);
    let grants = grants.iter().map(|g| AppGrant::parse(g).unwrap());
    grants
        .filter(|g| pattern.matches(g))
        .map(String::from)
        .collect()
}

const GRANTS: [&str; 5] = [
    "app:com.evil.one",
    "app:com.evil.two",
    "app:org.com.evil.three",
    "net.host",
    "net.host:evil.example:443",
];

#[test]
fn a_pattern_matches_whole_grants_only() {
    assert_eq!(matching(r"app:com\.evil\..*", &GRANTS), GRANTS[..2]);
    assert_eq!(matching("net.host", &GRANTS), ["net.host"]);
    assert_eq!(matching("evil", &GRANTS), [""; 0]);
    assert_eq!(
        matching("net.host|app", &GRANTS),
        ["net.host"],
        "both sides are anchored"
    );
    assert_eq!(matching(r"app:com\.evil\.(one|two)", &GRANTS), GRANTS[..2]);
}

#[test]
fn what_could_leave_the_anchors_or_the_engine_is_refused() {
    let long = "a".repeat(MAX_PATTERN_BYTES + 1);
    for form in ["", "a b", "a\nb", "é", long.as_str()] {
        assert_eq!(
            GrantPattern::compile(form).err(),
            Some(PatternFault::Form),
            "{form:?}"
        );
    }
    for syntax in ["a)|(?:b", "(a", "(?x)a#", r"(a)\1", "a(?=b)", r"\p{L}"] {
        let refused = GrantPattern::compile(syntax).err();
        assert_eq!(refused, Some(PatternFault::Syntax), "{syntax:?}");
    }
    assert!(
        GrantPattern::compile("((a{1000}){1000}){1000}").is_err(),
        "it would not fit"
    );
}

/// Patterns that take a backtracking engine exponential time, on the longest grant that makes
/// them fail at the end. Bounded generously: the engine takes well under a millisecond each.
#[test]
fn a_hostile_pattern_stays_linear() {
    let grant = AppGrant::parse(&format!("app:{}.{}", "a".repeat(31), "a".repeat(31))).unwrap();
    let host = format!(
        "net.host:{}.b:443",
        [&"a".repeat(60); 3].map(|s| s.as_str()).join(".")
    );
    let host = AppGrant::parse(&host).unwrap();
    let nested = format!("{}a{}!", "(".repeat(6), "*)".repeat(6));
    let optional = format!("{}{}!", "a?".repeat(40), "a".repeat(40));
    for pattern in [
        "(.*)*!",
        "(.+)+!",
        "(.|.)*!",
        "(a*)*b!",
        "(.*.*.*.*.*)*!",
        &nested,
        &optional,
    ] {
        let started = Instant::now();
        let compiled = GrantPattern::compile(pattern).expect(pattern);
        for _ in 0..100 {
            assert!(!compiled.matches(&grant) && !compiled.matches(&host));
        }
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "{pattern}: {:?}",
            started.elapsed()
        );
    }
}
