//! `net.host.public` past its first answer: a redirect, a name that changes its answer, and the
//! limits every app has.

use super::public_web::{refused, world_granting, PUBLIC, SITE};
use super::*;
use citadel_app_net_policy::{MAX_REQUESTS_PER_MINUTE, MAX_RESPONSE_BODY_BYTES};
use citadel_internal_service_types::{AppFetchLimit, AppFetchRefusal};

/// Each hop the app goes on to is a request of its own, judged from the start.
#[tokio::test]
async fn a_redirect_may_lead_to_another_site_and_to_nowhere_else() {
    for (target, opens) in [
        ("https://example.org/", true),
        ("http://example.org/", false),
        ("https://inside.example/", false),
        ("https://chat.acme.example/", false),
        ("https://local.avarok.net/", false),
        ("https://192.168.0.1/", false),
        ("https://169.254.169.254/", false),
    ] {
        let w = world_granting(PUBLIC);
        w.resolver.answer("example.com", &[SITE]);
        w.resolver.answer("example.org", &["93.184.216.99"]);
        w.resolver.answer("inside.example", &["10.0.0.1"]);
        w.connector.reply(redirect(302, target));
        let first = w.open_site("https://example.com/").await.expect("opened");
        assert_eq!(first.headers[0].value, target);
        let next = w.open_site(&first.headers[0].value).await;
        assert_eq!(next.is_ok(), opens, "{target}");
        let connected = 1 + usize::from(opens);
        assert_eq!(w.connector.attempts().len(), connected, "{target}");
    }
}

/// Followed by the agent, a redirect stays on its host, and its name is asked and judged again.
#[tokio::test]
async fn a_followed_redirect_is_resolved_and_judged_again() {
    for (again, opens) in [(SITE, true), ("192.168.0.1", false), ("::1", false)] {
        let w = world_granting(PUBLIC);
        w.resolver.answer("example.com", &[SITE]);
        w.resolver.answer("example.com", &[again]);
        w.connector.reply(redirect(302, "/b"));
        let mut asked = grant(false, &[]);
        asked.public = true;
        let answer = w.fetch(&asked, &get("https://example.com/")).await;
        assert_eq!(answer.is_ok(), opens, "{again}");
        assert_eq!(w.connector.attempts().len(), 1 + usize::from(opens));
    }
}

/// The name answers a public address once, and then the router's.
#[tokio::test]
async fn a_name_that_changes_its_answer_gets_nowhere() {
    let w = world_granting(PUBLIC);
    w.resolver.answer("example.com", &[SITE]);
    w.resolver.answer("example.com", &["192.168.0.1"]);
    w.open_site("https://example.com/").await.expect("public");
    let attempt = &w.connector.attempts()[0];
    assert_eq!(attempt.connect, [format!("{SITE}:443").parse().unwrap()]);
    refused(&w, "https://example.com/").await;
}

#[tokio::test]
async fn the_limits_are_the_ones_every_app_has() {
    let w = world_granting(PUBLIC);
    w.resolver.answer("example.com", &[SITE]);
    w.connector
        .reply(ok(&vec![0; MAX_RESPONSE_BODY_BYTES as usize + 1]));
    let large = w.open_site("https://example.com/").await.map(|_| ());
    let limit = |which| Err(AppFetchRefusal::Limit(which));
    assert_eq!(large, limit(AppFetchLimit::ResponseBody));
    for _ in 1..MAX_REQUESTS_PER_MINUTE {
        w.open_site("https://example.com/")
            .await
            .expect("within the rate");
    }
    let more = w.open_site("https://example.com/").await.map(|_| ());
    assert_eq!(more, limit(AppFetchLimit::Rate));
}
