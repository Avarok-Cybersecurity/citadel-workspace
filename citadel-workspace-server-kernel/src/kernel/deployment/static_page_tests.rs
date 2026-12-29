//! Controls, each seen red: drop the empty-page arm, the byte limit, or `check_file` in
//! `StaticPage::check`; answer only the entry file's own address in `placement`.

use super::static_page::{content_hash, StaticPage};
use super::{Deployment, Invalid};
use citadel_workspace_types::public_path::PublicPath;
use citadel_workspace_types::publishing::{PublishContent, PublishFile, MAX_PUBLISH_BYTES};

fn page(files: &[(&str, &str)]) -> PublishContent {
    PublishContent {
        title: "  Stealth  ".into(),
        description: "What we make".into(),
        files: files
            .iter()
            .map(|(path, text)| PublishFile {
                path: (*path).into(),
                text: (*text).into(),
            })
            .collect(),
    }
}

fn why(content: PublishContent) -> String {
    let Err(Invalid(why)) = StaticPage::check(content, &PublicPath::root()) else {
        panic!("the page was accepted");
    };
    why
}

#[test]
fn a_page_may_hold_any_script() {
    let html = "<script>fetch('/x').then(() => eval('1'))</script>";
    let checked = StaticPage::check(page(&[("index.html", html)]), &PublicPath::root()).unwrap();
    assert_eq!(checked.get().files[0].text, html);
    assert_eq!(checked.get().title, "Stealth");
}

#[test]
fn what_cannot_stand_at_an_address_is_refused_in_words() {
    let html = ("index.html", "<p>hi</p>");
    let big = "a".repeat(MAX_PUBLISH_BYTES);
    for (files, says) in [
        (vec![], "needs its index.html"),
        (vec![("other.html", "x")], "needs its index.html"),
        (vec![("index.html", " \n ")], "empty"),
        (vec![html, ("api/v1.json", "{}")], "kept free"),
        (
            vec![html, ("../secret.txt", "x")],
            "cannot be part of an address",
        ),
        (vec![html, ("run.wasm", "x")], "not a kind of file"),
        (vec![html, html], "two files called"),
        (vec![html, ("big.txt", big.as_str())], "too large"),
    ] {
        let message = why(page(&files));
        assert!(message.contains(says), "{message:?} does not say {says:?}");
    }
    let untitled = PublishContent {
        title: " ".into(),
        ..page(&[html])
    };
    assert!(why(untitled).contains("title"));
    let split = PublishContent {
        title: "a\nb".into(),
        ..page(&[html])
    };
    assert!(why(split).contains("one line"));
}

#[test]
fn a_release_answers_its_folder_and_each_file() {
    let content = page(&[("index.html", "<p>hi</p>"), ("css/site.css", "p{}")]);
    for (path, prefix) in [
        (PublicPath::root(), "/"),
        (
            PublicPath::root().child("engineering").unwrap(),
            "/engineering/",
        ),
    ] {
        let checked = StaticPage::check(content.clone(), &path).unwrap();
        let release = StaticPage::build(checked, "olive", 7);
        let placed = StaticPage::placement(&release, &path);
        let answer = |address: String| {
            let found = placed.answers.iter().find(|a| a.address == address);
            &placed.files[found
                .unwrap_or_else(|| panic!("no answer at {address}"))
                .file]
        };
        assert_eq!(answer(prefix.to_string()).text, "<p>hi</p>");
        assert_eq!(answer(format!("{prefix}index.html")).text, "<p>hi</p>");
        let css = answer(format!("{prefix}css/site.css"));
        assert_eq!(css.media_type, "text/css; charset=utf-8");
        assert_eq!(placed.answers.len(), 3);
    }
}

#[test]
fn a_hash_names_the_content_and_not_the_order_or_the_split() {
    let root = PublicPath::root();
    let hash =
        |files: &[(&str, &str)]| content_hash(StaticPage::check(page(files), &root).unwrap().get());
    let (a, b) = (("a.txt", "1"), ("index.html", "2"));
    assert_eq!(hash(&[a, b]), hash(&[b, a]));
    assert_ne!(hash(&[a, b]), hash(&[("a.txt", "2"), ("index.html", "1")]));
    assert_ne!(
        hash(&[("index.html", "2"), ("a.txt", "bc")]),
        hash(&[("index.html", "2"), ("a.txt", "b")])
    );
}

#[test]
fn a_release_is_named_by_its_content_its_publisher_and_its_time() {
    let build = |by: &str, at: u64| {
        let checked = StaticPage::check(page(&[("index.html", "x")]), &PublicPath::root()).unwrap();
        StaticPage::build(checked, by, at).id
    };
    assert_eq!(build("olive", 7), build("olive", 7));
    assert_ne!(build("olive", 7), build("adam", 7));
    assert_ne!(build("olive", 7), build("olive", 8));
}
