//! What is read off a page, and how much of it.

use super::super::head::{read, PageHead};
use super::*;

async fn of(page: &str) -> Result<LinkPreview, LinkPreviewRefusal> {
    let w = world().site("example.com").replies(html(page));
    w.preview("https://example.com/a/b?c=d").await
}

#[tokio::test]
async fn a_page_is_described_by_its_open_graph_tags() {
    let preview = of(r#"<!doctype html><html><head><title>Fallback</title>
        <meta property="og:title" content="Cats &amp; &#x201C;dogs&#8221;">
        <META content='Example  News' PROPERTY=og:site_name>
        </head><body>"#)
    .await
    .expect("a preview");
    assert_eq!(
        preview.title.as_deref(),
        Some("Cats & \u{201c}dogs\u{201d}")
    );
    assert_eq!(preview.site_name.as_deref(), Some("Example News"));
    assert_eq!(preview.url, "https://example.com/a/b?c=d");
}

#[tokio::test]
async fn a_page_with_only_a_title_is_described_by_it() {
    let preview = of("<title>\n  Plain\n title </title>")
        .await
        .expect("a preview");
    assert_eq!(preview.title.as_deref(), Some("Plain title"));
}

#[tokio::test]
async fn a_page_with_nothing_to_show_has_no_preview() {
    for page in [
        "",
        "<head></head>",
        "<title>  </title>",
        r#"<meta property="og:site_name" content="Only a name">"#,
        "{\"not\": \"html\"}",
    ] {
        assert_eq!(of(page).await, Err(LinkPreviewRefusal::NoPreview), "{page}");
    }
}

#[test]
fn only_the_head_is_believed() {
    let nothing = PageHead::default();
    for page in [
        r#"<body><meta property="og:title" content="From a comment box">"#,
        r#"</head><title>late</title>"#,
        r#"<!-- <title>commented</title> -->"#,
        r#"<script>"<title>scripted</title>"</script>"#,
        r#"<meta name="description" content="og:title">"#,
        r#"<metadata property="og:title" content="no">"#,
        "<title>never closed",
        "<meta property='og:title' content='never closed",
        "<script>never closed <title>x</title>",
        "<",
        "<meta",
    ] {
        let read = read(page);
        // An unclosed attribute is still a value; nothing else here is.
        if page.ends_with("never closed") && page.starts_with("<meta") {
            assert_eq!(read.title.as_deref(), Some("never closed"));
        } else {
            assert_eq!(read, nothing, "{page}");
        }
    }
}

#[test]
fn a_quoted_value_may_hold_anything() {
    let head = read(r#"<meta content="a > b <title>x</title>" property="og:title">"#);
    assert_eq!(head.title.as_deref(), Some("a > b <title>x</title>"));
}

#[tokio::test]
async fn a_title_cannot_hide_or_reorder_what_is_around_it() {
    let preview = of("<title>bank\u{202e}moc.live\u{200b}\u{0007}</title>")
        .await
        .expect("a preview");
    assert_eq!(preview.title.as_deref(), Some("bankmoc.live"));
}

#[tokio::test]
async fn a_long_title_is_cut_to_what_a_card_may_carry() {
    let preview = of(&format!("<title>{}</title>", "\u{e9}".repeat(5000)))
        .await
        .expect("a preview");
    let title = preview.title.clone().expect("a title");
    assert_eq!(title.chars().count(), LinkPreview::MAX_TITLE_CHARS);
    assert!(title.ends_with('\u{2026}') && preview.is_within_limits());
}

/// A page in an encoding this does not read says nothing rather than nonsense.
#[tokio::test]
async fn a_title_that_is_not_utf8_is_not_shown() {
    let w = world().site("example.com").replies(reply(
        "text/html; charset=windows-1251",
        b"<title>\xcf\xf0\xe8</title>",
    ));
    assert!(w.preview("https://example.com/").await.is_err());
}

#[tokio::test]
async fn only_a_page_that_says_it_is_one_is_read() {
    let body = b"<title>x</title>";
    let mut compressed = reply("text/html", body);
    compressed
        .headers
        .push(("content-encoding".into(), "gzip".into()));
    let mut missing = reply("text/html", body);
    missing.status = 404;
    let refused = [
        reply("application/json", body),
        reply("application/octet-stream", body),
        reply("image/svg+xml", body),
        compressed,
        missing,
    ];
    for answer in refused {
        let w = world().site("example.com").replies(answer.clone());
        let got = w.preview("https://example.com/").await;
        assert_eq!(
            got,
            Err(LinkPreviewRefusal::NoPreview),
            "{:?}",
            answer.headers
        );
    }
}

/// The tag may be split anywhere between chunks, and nothing after the head is wanted.
#[tokio::test]
async fn reading_stops_at_the_end_of_the_head_or_at_the_cap() {
    let mut split = reply("text/html", b"<title>one</title></he");
    split.chunks.push(b"ad><title>two</title>".to_vec());
    let w = world().site("example.com").replies(split);
    let preview = w.preview("https://example.com/").await.expect("a preview");
    assert_eq!(preview.title.as_deref(), Some("one"));

    let mut endless = reply("text/html", b"<title>early</title>");
    endless
        .chunks
        .extend((0..64).map(|_| vec![b' '; 64 * 1024]));
    endless
        .chunks
        .push(b"<meta property=og:title content=late>".to_vec());
    let w = world().site("example.com").replies(endless);
    let preview = w.preview("https://example.com/").await.expect("a preview");
    assert_eq!(preview.title.as_deref(), Some("early"));
}

/// The scanner meets whatever a site sends: it ends, and it does not panic.
#[test]
fn no_page_is_too_broken_to_read() {
    for piece in [
        "<",
        "<meta ",
        "<title>",
        "<!--",
        "&",
        "&#",
        "&#x110000;",
        "'\"",
        "<script ",
        "\u{130}<meta content=\u{e9}",
    ] {
        let _head = read(&piece.repeat(20_000));
    }
    proptest::proptest!(|(page in "(<|>|=|'|\"|/|&|;|#|meta |title|/title|script|!--|og:title|content|property|é| ){0,60}")| {
        let _head = read(&page);
    });
}
