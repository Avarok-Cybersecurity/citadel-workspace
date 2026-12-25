//! What a session is for. A relay host serves its own name only (`EDGE_HOST`, e.g.
//! `turn1.wt.avarok.net`, the one its certificate names):
//!
//! - `/t/<org>` is relayed to the upstream template with `{org}` filled in;
//! - `/probe` is a measurement session the edge answers itself (`probe`), never relayed;
//! - `/p/<token>` is one side of a datagram pair (`pair_pump`), relayed to the other side only.
//!   Only the token's shape is checked here; whether it is genuine needs the clock and keys.
//!
//! Nothing else is relayed, so the edge is never an open proxy.

use crate::refusal::Refusal;

const ORG_PLACEHOLDER: &str = "{org}";
const TENANT_PREFIX: &str = "/t/";
const PAIR_PREFIX: &str = "/p/";
pub const PROBE_PATH: &str = "/probe";
/// A DNS label: what a workspace's slug can be (and nothing that could reshape the upstream URL).
const MAX_LABEL: usize = 63;
const MAX_HOST: usize = 253;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    /// Relay to this upstream WebSocket URL.
    Workspace(String),
    /// Echo locally, for the client's measurement of this path.
    Probe,
    /// One side of a datagram pair, by this (not yet verified) token.
    Pair(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Router {
    /// `turn1.wt.avarok.net`, lowercase.
    host: String,
    /// `wss://{org}.work.avarok.net/`.
    template: String,
}

impl Router {
    pub fn new(host: &str, template: &str) -> Result<Self, String> {
        let host = host.trim().to_ascii_lowercase();
        if host.len() > MAX_HOST || !host.contains('.') || !host.split('.').all(is_label) {
            return Err(format!("EDGE_HOST is this relay's host name, not {host:?}"));
        }
        let template = template.trim().to_string();
        if !(template.starts_with("wss://") || template.starts_with("ws://")) {
            return Err("EDGE_UPSTREAM_TEMPLATE is a ws:// or wss:// URL".into());
        }
        if template.matches(ORG_PLACEHOLDER).count() != 1 {
            return Err(format!(
                "EDGE_UPSTREAM_TEMPLATE names {ORG_PLACEHOLDER} exactly once"
            ));
        }
        Ok(Self { host, template })
    }

    /// The route for a session's `:authority` and `:path`, or why it is refused.
    pub fn route(&self, authority: &str, path: &str) -> Result<Route, Refusal> {
        let host = strip_port(authority).ok_or(Refusal::NotRelayed)?;
        if !host.eq_ignore_ascii_case(&self.host) {
            return Err(Refusal::NotRelayed);
        }
        if path == PROBE_PATH {
            return Ok(Route::Probe);
        }
        if let Some(token) = path.strip_prefix(PAIR_PREFIX) {
            let shaped = token.len() == crate::pair_token::HEX_LEN
                && token
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
            return if shaped {
                Ok(Route::Pair(token.to_string()))
            } else {
                Err(Refusal::NotRelayed)
            };
        }
        let org = path
            .strip_prefix(TENANT_PREFIX)
            .ok_or(Refusal::NotRelayed)?;
        if !is_label(org) {
            return Err(Refusal::NotRelayed);
        }
        Ok(Route::Workspace(self.template.replacen(
            ORG_PLACEHOLDER,
            org,
            1,
        )))
    }
}

/// `host` from `host[:port]`; `None` for an IPv6 literal or a malformed port.
fn strip_port(authority: &str) -> Option<&str> {
    if authority.starts_with('[') {
        return None;
    }
    match authority.rsplit_once(':') {
        None => Some(authority),
        Some((host, port)) if !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => {
            Some(host)
        }
        Some(_) => None,
    }
}

fn is_label(org: &str) -> bool {
    let bytes = org.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= MAX_LABEL
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
        && bytes[0] != b'-'
        && bytes[bytes.len() - 1] != b'-'
}

#[cfg(test)]
mod tests {
    use super::*;

    fn router() -> Router {
        Router::new("turn1.wt.avarok.net", "wss://{org}.work.avarok.net/").unwrap()
    }

    #[test]
    fn a_workspace_path_on_this_host_maps_to_its_websocket() {
        let r = router();
        assert_eq!(
            r.route("turn1.wt.avarok.net", "/t/acme-2").unwrap(),
            Route::Workspace("wss://acme-2.work.avarok.net/".into())
        );
        assert_eq!(
            r.route("TURN1.wt.avarok.net:443", "/t/acme").unwrap(),
            Route::Workspace("wss://acme.work.avarok.net/".into())
        );
    }

    #[test]
    fn the_probe_path_is_answered_here() {
        assert_eq!(
            router().route("turn1.wt.avarok.net", "/probe").unwrap(),
            Route::Probe
        );
    }

    #[test]
    fn a_pair_path_carries_its_token_only_if_it_has_the_shape_of_one() {
        let r = router();
        let token = "0a".repeat(crate::pair_token::HEX_LEN / 2);
        assert_eq!(
            r.route("turn1.wt.avarok.net", &format!("/p/{token}"))
                .unwrap(),
            Route::Pair(token.clone())
        );
        for path in [
            "/p/".to_string(),
            format!("/p/{}", &token[1..]),
            format!("/p/{token}0"),
            format!("/p/{}", token.to_uppercase()),
            format!("/p/{token}/x"),
            format!("/p/{}g", &token[1..]),
        ] {
            assert_eq!(
                r.route("turn1.wt.avarok.net", &path),
                Err(Refusal::NotRelayed),
                "{path}"
            );
        }
        let elsewhere = r.route("turn2.wt.avarok.net", &format!("/p/{token}"));
        assert_eq!(elsewhere, Err(Refusal::NotRelayed));
    }

    #[test]
    fn anything_else_is_not_relayed() {
        let r = router();
        for (authority, path) in [
            ("turn2.wt.avarok.net", "/t/acme"),
            ("evil.example", "/t/acme"),
            ("wt.avarok.net", "/t/acme"),
            ("acme.wt.avarok.net", "/"),
            ("turn1.wt.avarok.net.evil.example", "/t/acme"),
            ("x.turn1.wt.avarok.net", "/t/acme"),
            ("turn1.wt.avarok.net", "/"),
            ("turn1.wt.avarok.net", "/t/"),
            ("turn1.wt.avarok.net", "/t/acme/x"),
            ("turn1.wt.avarok.net", "/t/ACME"),
            ("turn1.wt.avarok.net", "/t/-acme"),
            ("turn1.wt.avarok.net", "/t/acme_1"),
            ("turn1.wt.avarok.net", "/t/acme.evil"),
            ("turn1.wt.avarok.net", "/t/acme?x=1"),
            ("turn1.wt.avarok.net", "/probe/"),
            ("turn1.wt.avarok.net", "/probe?x"),
            ("turn1.wt.avarok.net:x", "/t/acme"),
            ("[::1]:443", "/t/acme"),
            ("acme@turn1.wt.avarok.net", "/t/acme"),
        ] {
            assert_eq!(
                r.route(authority, path),
                Err(Refusal::NotRelayed),
                "{authority} {path}"
            );
        }
        let long = format!("/t/{}", "a".repeat(64));
        assert_eq!(
            r.route("turn1.wt.avarok.net", &long),
            Err(Refusal::NotRelayed)
        );
    }

    #[test]
    fn a_host_or_template_that_could_misroute_is_refused_at_start() {
        for host in [
            "",
            "wt",
            ".wt.avarok.net",
            "turn1..avarok.net",
            "a b.net",
            "x/y.net",
        ] {
            assert!(
                Router::new(host, "wss://{org}.work.avarok.net/").is_err(),
                "{host}"
            );
        }
        let h = "turn1.wt.avarok.net";
        assert!(Router::new(h, "https://{org}.work.avarok.net/").is_err());
        assert!(Router::new(h, "wss://work.avarok.net/").is_err());
        assert!(Router::new(h, "wss://{org}.{org}.avarok.net/").is_err());
    }
}
