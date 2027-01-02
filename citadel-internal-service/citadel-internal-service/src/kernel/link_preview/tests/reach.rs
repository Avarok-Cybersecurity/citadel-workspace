//! What a preview may and may not contact.

use super::*;
use crate::kernel::apps::net::tests::fakes::redirect;

const REFUSED: Result<LinkPreview, LinkPreviewRefusal> = Err(LinkPreviewRefusal::NoPreview);

#[tokio::test]
async fn an_address_that_is_not_public_is_never_connected_to() {
    for address in [
        "127.0.0.1",
        "10.0.0.5",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "100.100.100.200",
        "224.0.0.1",
        "255.255.255.255",
        "0.0.0.0",
        "::1",
        "::",
        "fe80::1",
        "fd00::1",
        "fd00:ec2::254",
        "ff02::1",
        "::ffff:127.0.0.1",
        "64:ff9b::a00:5",
        "2002:7f00:1::",
    ] {
        let w = world();
        // Beside a public address: one bad answer refuses the name.
        w.resolver.answer("evil.example", &[PUBLIC, address]);
        assert_eq!(
            w.preview("https://evil.example/").await,
            REFUSED,
            "{address}"
        );
        assert_eq!(w.asked(), Vec::<String>::new(), "{address}");
    }
}

#[tokio::test]
async fn a_url_that_is_not_plain_https_is_never_even_resolved() {
    for url in [
        "http://example.com/",
        "https://user:pass@example.com/",
        "https://example.com:22/",
        "https://example.com:23456/",
        // The port this agent was bound to, which the policy would otherwise admit.
        "https://example.com:8443/",
        "https://127.0.0.1/",
        "https://[::1]/",
        "https://0x7f.1/",
        "https://2130706433/",
        "https://local.avarok.net/",
        "https://acme.work.avarok.net/",
        "https://localhost/",
        "file:///etc/passwd",
        "ftp://example.com/",
        "not a url",
    ] {
        let w = world().site("example.com");
        assert_eq!(w.preview(url).await, REFUSED, "{url}");
        assert_eq!(w.asked(), Vec::<String>::new(), "{url}");
        assert!(
            w.resolver
                .lookups
                .lock()
                .iter()
                .all(|host| host == "localhost"),
            "{url}"
        );
    }
}

/// The connection is made to the addresses that were checked, so a name that answers
/// differently the second time moves nothing.
#[tokio::test]
async fn a_name_that_rebinds_is_connected_to_only_where_it_was_checked() {
    let w = world().replies(titled("ok"));
    w.resolver.answer("rebind.example", &[PUBLIC]);
    w.resolver.answer("rebind.example", &["127.0.0.1"]);
    assert!(w.preview("https://rebind.example/").await.is_ok());
    let attempts = w.connector.attempts();
    assert_eq!(attempts.len(), 1);
    assert_eq!(
        attempts[0].connect,
        vec![format!("{PUBLIC}:443").parse().unwrap()]
    );
    assert_eq!(w.resolver.lookups.lock().len(), 1);
}

#[tokio::test]
async fn a_redirect_is_followed_to_another_public_site_and_checked_again() {
    let w = world().site("example.com").site("www.example.org");
    let w = w
        .replies(redirect(301, "https://www.example.org/there"))
        .replies(titled("Arrived"));
    let preview = w.preview("https://example.com/").await.expect("a preview");
    assert_eq!(preview.title.as_deref(), Some("Arrived"));
    // The card is of the link in the message, wherever it led.
    assert_eq!(preview.url, "https://example.com/");

    for location in [
        "http://www.example.org/",
        "https://inside.example/",
        "https://169.254.169.254/latest/meta-data/",
        "https://local.avarok.net/",
        "file:///etc/passwd",
        "//inside.example/",
    ] {
        let w = world().site("example.com").replies(redirect(302, location));
        w.resolver.answer("inside.example", &["192.168.1.1"]);
        assert_eq!(
            w.preview("https://example.com/").await,
            REFUSED,
            "{location}"
        );
        assert_eq!(w.asked().len(), 1, "{location}");
    }
}

#[tokio::test]
async fn redirects_end() {
    let mut w = world().site("example.com");
    for _ in 0..10 {
        w = w.replies(redirect(302, "/again"));
    }
    assert_eq!(w.preview("https://example.com/").await, REFUSED);
    assert_eq!(w.asked().len(), 4);
}

#[tokio::test]
async fn a_site_is_told_nothing_about_who_asks() {
    let w = world().site("example.com").replies(titled("ok"));
    let _preview = w.preview("https://example.com/").await;
    let names: Vec<String> = w.connector.attempts()[0]
        .headers
        .iter()
        .map(|(name, _)| name.clone())
        .collect();
    assert_eq!(names, ["accept", "user-agent"]);
    let said = format!("{:?}", w.connector.attempts()[0].headers).to_lowercase();
    assert!(
        !said.contains("citadel") && !said.contains("avarok"),
        "{said}"
    );
}

/// On paused time: a site that never answers costs eight seconds and no more.
#[tokio::test(start_paused = true)]
async fn a_site_that_never_answers_is_given_up_on() {
    let w = world().site("example.com");
    w.connector
        .hangs
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let before = tokio::time::Instant::now();
    assert_eq!(w.preview("https://example.com/").await, REFUSED);
    assert_eq!(before.elapsed().as_secs(), 8);
}

#[tokio::test(start_paused = true)]
async fn only_a_few_previews_are_made_at_once_and_only_so_many_a_minute() {
    let w = world().site("example.com");
    w.connector
        .hangs
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let five = (0..5).map(|_| w.preview("https://example.com/"));
    let busy = futures::future::join_all(five)
        .await
        .into_iter()
        .filter(|r| *r == Err(LinkPreviewRefusal::Busy))
        .count();
    assert_eq!(busy, 1);

    let w = world().site("example.com");
    let mut outcomes = Vec::new();
    for _ in 0..61 {
        w.connector.reply(titled("ok"));
        outcomes.push(w.preview("https://example.com/").await.is_ok());
    }
    assert_eq!(outcomes.iter().filter(|ok| **ok).count(), 60);
    assert!(!outcomes[60]);
}

#[test]
fn an_agent_that_does_not_know_its_own_origin_makes_none() {
    let ports = NetPorts {
        resolver: Box::new(Arc::new(FakeResolver::default())),
        connector: Box::new(Arc::new(FakeConnector::default())),
        clock: Box::new(Arc::new(FakeClock::default())),
        attached: Box::new(Arc::new(FakeAttached::default())),
    };
    let config = AppNetConfig {
        page_origin_hosts: vec![],
        agent_port: 23456,
    };
    assert!(LinkPreviews::new(&config, ports).is_none());
}
