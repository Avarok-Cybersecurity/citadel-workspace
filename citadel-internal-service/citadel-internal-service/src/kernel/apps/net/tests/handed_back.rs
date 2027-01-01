//! A redirect handed back: it is the answer, nothing is followed, and what the app asks next is
//! decided, resolved and pinned from the start.

use super::super::body::Fetched;
use super::*;
use citadel_app_net_policy::{MAX_REQUESTS_PER_MINUTE, MAX_URL_BYTES};
use citadel_internal_service_types::{AppFetchLimit, AppFetchRefusal};

const ASKED: [&str; 2] = ["api.acme.com", "evil.example"];

impl World {
    async fn hop(&self, private: bool, url: &str) -> Result<Fetched, AppFetchRefusal> {
        let (key, grant, request) = (key(), grant(private, &ASKED), get(url));
        let mut input = self.input(&key, APP, &grant, &request);
        input.hand_back_redirects = true;
        self.net.fetch(input, deadline()).await
    }
}

fn location(fetched: &Fetched) -> Option<&str> {
    let first = fetched.headers.first()?;
    (first.name == "location").then_some(first.value.as_str())
}

#[tokio::test]
async fn every_redirect_status_is_the_answer_and_nothing_is_followed() {
    for status in [301, 302, 303, 307, 308] {
        let w = world();
        w.resolver.answer("api.acme.com", &["93.184.216.34"]);
        w.connector.reply(redirect(status, "../next?a=1"));
        let fetched = w
            .hop(false, "https://api.acme.com/a/b")
            .await
            .expect("answered");
        assert_eq!((fetched.status, fetched.redirects), (status, 0));
        assert_eq!(
            location(&fetched),
            Some("../next?a=1"),
            "as the server wrote it"
        );
        assert_eq!(w.connector.attempts().len(), 1, "{status} was followed");
        assert_eq!(w.resolver.lookups.lock().len(), 1);
    }
}

/// Hostile: where the redirect points is only text. Asking for it is refused, as it would be
/// from the start, private grant or not, and no connection is attempted.
#[tokio::test]
async fn a_redirect_to_where_no_app_may_go_is_refused_when_it_is_asked_for() {
    for target in [
        "https://127.0.0.1/",
        "https://127.0.0.1:8443/",
        "https://169.254.169.254/latest/meta-data",
        "https://local.avarok.net/",
        "https://acme.work.avarok.net/",
        "https://unlisted.example/",
        "https://192.168.0.10/",
        "http://api.acme.com/",
        "file:///etc/passwd",
    ] {
        let w = world();
        w.resolver.answer("api.acme.com", &["93.184.216.34"]);
        w.connector.reply(redirect(302, target));
        let fetched = w
            .hop(false, "https://api.acme.com/")
            .await
            .expect("answered");
        let next = location(&fetched).expect("a location").to_string();
        assert_eq!(
            w.hop(false, &next).await,
            Err(AppFetchRefusal::Policy),
            "{target}"
        );
        assert_eq!(w.connector.attempts().len(), 1, "{target}");
    }
}

/// Hostile: the name answers a public address for the first hop and another one for the next.
#[tokio::test]
async fn a_name_that_turns_private_between_hops_is_refused() {
    for turned in [
        "10.0.0.1",
        "127.0.0.1",
        "169.254.1.1",
        "::1",
        "fe80::1",
        "fd00::1",
        "::ffff:192.168.0.1",
    ] {
        let w = world();
        w.resolver.answer("api.acme.com", &["93.184.216.34"]);
        w.resolver.answer("api.acme.com", &[turned]);
        w.connector
            .reply(redirect(302, "https://api.acme.com/again"));
        w.hop(false, "https://api.acme.com/").await.expect("public");
        let again = w.hop(false, "https://api.acme.com/again").await;
        assert_eq!(again, Err(AppFetchRefusal::Policy), "{turned}");
        assert_eq!(w.connector.attempts().len(), 1, "{turned}");
    }
}

#[tokio::test]
async fn one_private_address_among_public_ones_refuses_the_name() {
    let w = world();
    w.resolver
        .answer("api.acme.com", &["93.184.216.34", "10.0.0.1"]);
    assert_eq!(
        w.hop(false, "https://api.acme.com/").await,
        Err(AppFetchRefusal::Policy)
    );
    assert!(w.connector.attempts().is_empty());
}

/// A listed host other than the first is the app's to choose; followed, it is refused.
#[tokio::test]
async fn the_app_may_go_on_to_another_host_it_was_given() {
    let w = world();
    w.resolver.answer("api.acme.com", &["93.184.216.34"]);
    w.resolver.answer("evil.example", &["93.184.216.99"]);
    w.connector.reply(redirect(302, "https://evil.example/"));
    w.hop(false, "https://api.acme.com/")
        .await
        .expect("answered");
    assert_eq!(
        w.hop(false, "https://evil.example/")
            .await
            .expect("listed")
            .status,
        200
    );
    let hosts: Vec<_> = w.connector.attempts().into_iter().map(|a| a.host).collect();
    assert_eq!(hosts, ["api.acme.com", "evil.example"]);
}

/// Hostile: a loop costs the app its own requests, one a hop, and ends at the minute's limit.
#[tokio::test]
async fn a_loop_ends_at_the_rate_limit() {
    let w = world();
    w.resolver.answer("api.acme.com", &["93.184.216.34"]);
    for _ in 0..MAX_REQUESTS_PER_MINUTE {
        w.connector.reply(redirect(302, "https://api.acme.com/"));
        let fetched = w
            .hop(false, "https://api.acme.com/")
            .await
            .expect("within the rate");
        assert_eq!(location(&fetched), Some("https://api.acme.com/"));
    }
    let limit = AppFetchRefusal::Limit(AppFetchLimit::Rate);
    assert_eq!(w.hop(false, "https://api.acme.com/").await, Err(limit));
}

/// The location is the answer: other headers neither crowd it out nor shorten it.
#[tokio::test]
async fn a_long_location_behind_many_headers_arrives_whole() {
    let long = format!("https://api.acme.com/{}", "a".repeat(4000));
    for (value, want) in [
        (long.clone(), Some(long)),
        ("x".repeat(MAX_URL_BYTES + 1), None),
    ] {
        let w = world();
        w.resolver.answer("api.acme.com", &["93.184.216.34"]);
        let mut reply = redirect(302, &value);
        for n in 0..40 {
            reply.headers.insert(0, (format!("x-{n}"), "1".into()));
        }
        reply.headers.push(("set-cookie".into(), "a=b".into()));
        w.connector.reply(reply);
        let fetched = w
            .hop(false, "https://api.acme.com/")
            .await
            .expect("answered");
        assert_eq!(location(&fetched), want.as_deref());
        assert!(fetched.headers.iter().all(|h| h.name != "set-cookie"));
    }
}
