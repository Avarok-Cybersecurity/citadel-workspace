//! Each guard against a request built by hand. The wire-level versions, through a real listener,
//! are in websockets_guard_tests.rs.
//!
//! Negative controls (each applied, run red, reverted):
//! - `HostPolicy::permits` returning `true` → the three Host tests go red.
//! - deleting the `NullOrigin` arm → `a_null_origin_is_refused` goes red. (The wire test in
//!   websockets_guard_tests.rs stays green: "null" can never be listed, so it is still refused
//!   as unlisted. The arm names the reason; the allowlist is the backstop.)
//! - `from_a_browser` returning `false` → `a_browser_without_an_origin_is_refused` goes red.
//! - deleting the native path's `origin.is_some()` refusal → the Origin-on-native test goes red.

use super::*;

const PORT: u16 = 23456;
const HOSTED: &str = "https://work.avarok.net";

fn allow(spec: &str) -> OriginPolicy {
    OriginPolicy::parse(spec).unwrap()
}

fn hosts(origins: &OriginPolicy) -> HostPolicy {
    HostPolicy::for_listener(PORT, origins, Some("local.avarok.net"))
}

fn request(pairs: &[(&'static str, &str)]) -> HeaderMap {
    let mut headers = HeaderMap::new();
    for (name, value) in pairs {
        headers.insert(*name, value.parse().unwrap());
    }
    headers
}

fn plain(
    pairs: &[(&'static str, &str)],
    origins: &OriginPolicy,
) -> Result<Option<String>, Refusal> {
    admit(&request(pairs), Arrival::Plain, origins, &hosts(origins))
}

#[test]
fn the_hosted_page_over_plain_loopback_is_admitted() {
    let origins = allow(HOSTED);
    for host in [
        "127.0.0.1:23456",
        "localhost:23456",
        "[::1]:23456",
        "LOCALHOST:23456",
    ] {
        assert_eq!(
            plain(&[("host", host), ("origin", HOSTED)], &origins),
            Ok(Some(HOSTED.to_string())),
            "{host}"
        );
    }
}

/// DNS rebinding: `evil.example` resolved to 127.0.0.1 sends its own name as Host.
#[test]
fn a_rebound_host_is_refused_even_with_a_listed_origin() {
    let origins = allow(HOSTED);
    for host in [
        "evil.example:23456",
        "work.avarok.net:23456",
        "127.0.0.1.evil.example:23456",
    ] {
        assert_eq!(
            plain(&[("host", host), ("origin", HOSTED)], &origins),
            Err(Refusal::HostNotThisListener),
            "{host}"
        );
    }
}

#[test]
fn another_port_or_no_host_is_refused() {
    let origins = allow(HOSTED);
    assert_eq!(
        plain(&[("host", "127.0.0.1:8080"), ("origin", HOSTED)], &origins),
        Err(Refusal::HostNotThisListener)
    );
    assert_eq!(
        plain(&[("origin", HOSTED)], &origins),
        Err(Refusal::HostNotThisListener)
    );
}

/// The dev proxies (vite, nginx) forward the page's own Host, which is a listed loopback origin.
#[test]
fn a_listed_loopback_origin_is_an_accepted_host_and_a_public_one_is_not() {
    let origins = allow("http://localhost:5291,https://work.avarok.net");
    let policy = hosts(&origins);
    assert!(policy.permits(Arrival::Plain, Some("localhost:5291")));
    assert!(!policy.permits(Arrival::Plain, Some("work.avarok.net")));
    assert!(!policy.permits(Arrival::Plain, Some("localhost:5292")));
}

#[test]
fn the_bridge_accepts_only_its_certificate_name() {
    let origins = allow(HOSTED);
    let policy = hosts(&origins);
    assert!(policy.permits(Arrival::Bridge, Some("local.avarok.net:23456")));
    assert!(!policy.permits(Arrival::Bridge, Some("127.0.0.1:23456")));
    assert!(!policy.permits(Arrival::Plain, Some("local.avarok.net:23456")));
    let unbridged = HostPolicy::for_listener(PORT, &origins, None);
    assert!(!unbridged.permits(Arrival::Bridge, Some("local.avarok.net:23456")));
}

#[test]
fn a_null_origin_is_refused() {
    let origins = allow(HOSTED);
    for null in ["null", "NULL"] {
        assert_eq!(
            plain(&[("host", "127.0.0.1:23456"), ("origin", null)], &origins),
            Err(Refusal::NullOrigin)
        );
    }
}

#[test]
fn a_browser_without_an_origin_is_refused() {
    let origins = allow(HOSTED);
    let base = ("host", "127.0.0.1:23456");
    assert_eq!(
        plain(&[base, ("sec-fetch-mode", "websocket")], &origins),
        Err(Refusal::BrowserWithoutOrigin)
    );
    assert_eq!(
        plain(&[base, ("user-agent", "Mozilla/5.0 (Macintosh)")], &origins),
        Err(Refusal::BrowserWithoutOrigin)
    );
}

/// The menu-bar app: no Origin, no browser markers. Admitted, as origin_policy.rs documents.
#[test]
fn a_native_client_without_an_origin_is_admitted() {
    let origins = allow(HOSTED);
    assert_eq!(
        plain(
            &[
                ("host", "127.0.0.1:23456"),
                ("user-agent", "CitadelAgent/1 CFNetwork")
            ],
            &origins
        ),
        Ok(None)
    );
}

#[test]
fn an_unlisted_origin_is_refused() {
    let origins = allow(HOSTED);
    assert_eq!(
        plain(
            &[
                ("host", "127.0.0.1:23456"),
                ("origin", "https://evil.example")
            ],
            &origins
        ),
        Err(Refusal::OriginNotListed)
    );
    // A tenant is a different origin until it is listed: exact, not a suffix match.
    assert_eq!(
        plain(
            &[
                ("host", "127.0.0.1:23456"),
                ("origin", "https://acme.work.avarok.net")
            ],
            &origins
        ),
        Err(Refusal::OriginNotListed)
    );
}

/// `*` is the explicit development opt-in; Host still applies to it.
#[test]
fn the_wildcard_still_checks_host() {
    assert_eq!(
        plain(
            &[("host", "evil.example:23456"), ("origin", "null")],
            &OriginPolicy::Any
        ),
        Err(Refusal::HostNotThisListener)
    );
    assert_eq!(
        plain(&[("host", "127.0.0.1:23456")], &OriginPolicy::Any),
        Ok(None)
    );
}

fn native(pairs: &[(&'static str, &str)]) -> Result<Option<String>, Refusal> {
    let origins = allow(HOSTED);
    admit(&request(pairs), Arrival::Native, &origins, &hosts(&origins))
}

#[test]
fn a_native_client_without_an_origin_is_admitted_on_the_native_path() {
    assert_eq!(native(&[("host", "127.0.0.1:23456")]), Ok(None));
}

#[test]
fn any_origin_on_the_native_path_is_refused_even_a_listed_one() {
    for origin in [HOSTED, "https://evil.example", "null"] {
        assert_eq!(
            native(&[("host", "127.0.0.1:23456"), ("origin", origin)]),
            Err(Refusal::OriginOnNativePath),
            "{origin}"
        );
    }
}

#[test]
fn the_native_path_keeps_the_host_check() {
    assert_eq!(
        native(&[("host", "evil.example:23456")]),
        Err(Refusal::HostNotThisListener)
    );
    assert_eq!(
        native(&[("host", "local.avarok.net:23456")]),
        Err(Refusal::HostNotThisListener)
    );
    assert_eq!(
        native(&[("host", "localhost:5291")]),
        Err(Refusal::HostNotThisListener)
    );
}

#[test]
fn a_browser_on_the_native_path_without_an_origin_is_refused() {
    assert_eq!(
        native(&[("host", "127.0.0.1:23456"), ("sec-fetch-mode", "websocket")]),
        Err(Refusal::BrowserWithoutOrigin)
    );
}
