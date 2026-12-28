//! Control: drop the `RESERVED_AT_EVERY_LEVEL` half of `is_reserved` →
//! `api_is_kept_free_at_every_level` goes red.

use crate::public_path::*;

fn path(segments: &[&str]) -> PublicPath {
    segments
        .iter()
        .fold(PublicPath::root(), |at, s| at.child(s).unwrap())
}

#[test]
fn a_path_is_its_nodes_from_the_root_down() {
    assert_eq!(PublicPath::root().to_string(), "/");
    assert_eq!(PublicPath::root().of_file(ENTRY_FILE), "/index.html");
    let team = path(&["engineering", "team-a"]);
    assert_eq!(team.to_string(), "/engineering/team-a/");
    assert_eq!(team.of_file(ENTRY_FILE), "/engineering/team-a/index.html");
}

#[test]
fn api_is_kept_free_at_every_level() {
    for at in [
        path(&[]),
        path(&["engineering"]),
        path(&["engineering", "team-a"]),
    ] {
        for name in ["api", "API"] {
            assert_eq!(at.child(name), Err(PathRefusal::Reserved(name.into())));
        }
        for file in ["api", "api/v1.json", "docs/api/index.html"] {
            assert_eq!(
                at.check_file(file),
                Err(PathRefusal::Reserved("api".into())),
                "{at}{file}"
            );
        }
    }
}

#[test]
fn the_hosts_own_names_are_kept_free_at_the_first_level_only() {
    for name in RESERVED_AT_THE_ROOT {
        assert_eq!(
            PublicPath::root().child(name),
            Err(PathRefusal::Reserved(name.into()))
        );
        assert_eq!(
            PublicPath::root().check_file(name),
            Err(PathRefusal::Reserved(name.into()))
        );
    }
    assert!(path(&["engineering"]).child("apps").is_ok());
    assert!(path(&["engineering"]).check_file("assets/site.css").is_ok());
}

#[test]
fn a_segment_is_a_plain_lowercase_name() {
    let long = "a".repeat(MAX_SEGMENT_CHARS + 1);
    for bad in [
        "", "Team", "team a", "team/a", "..", "-a", "a-", "é", "a.b", &long,
    ] {
        assert_eq!(
            PublicPath::root().child(bad),
            Err(PathRefusal::Malformed(bad.into())),
            "{bad:?}"
        );
    }
    assert!(PublicPath::root()
        .child(&"a".repeat(MAX_SEGMENT_CHARS))
        .is_ok());
}

#[test]
fn a_file_stays_inside_its_page() {
    for bad in [
        "",
        "/index.html",
        "../index.html",
        "css/../../x.css",
        "a//b.css",
        "css/",
        ".hidden",
        "Index.html",
        "a b.html",
        "a\\b.html",
        "a%2fb.html",
    ] {
        assert!(PublicPath::root().check_file(bad).is_err(), "{bad:?}");
    }
    for good in ["index.html", "css/site.css", "js/app_2.min.js"] {
        assert_eq!(PublicPath::root().check_file(good), Ok(()), "{good}");
    }
}
