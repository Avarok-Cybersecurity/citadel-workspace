//! Which workspace a session is for: `https://<org><suffix>/` maps to the upstream template with
//! `{org}` filled in. Nothing else is relayed, so the edge is never an open proxy.

use crate::refusal::Refusal;

const ORG_PLACEHOLDER: &str = "{org}";
/// A DNS label: what a workspace's slug can be (and nothing that could reshape the upstream URL).
const MAX_LABEL: usize = 63;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Router {
    /// `.wt.avarok.net`: the leading dot is part of it.
    suffix: String,
    /// `wss://{org}.work.avarok.net/`.
    template: String,
}

impl Router {
    pub fn new(suffix: &str, template: &str) -> Result<Self, String> {
        let suffix = suffix.trim().to_ascii_lowercase();
        if !suffix.starts_with('.') || suffix.len() < 4 || suffix.ends_with('.') {
            return Err(format!(
                "EDGE_HOST_SUFFIX is a domain with a leading dot, not {suffix:?}"
            ));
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
        Ok(Self { suffix, template })
    }

    /// The upstream WebSocket URL for a session's `:authority` and `:path`, or why it is refused.
    pub fn upstream(&self, authority: &str, path: &str) -> Result<String, Refusal> {
        if path != "/" {
            return Err(Refusal::NotRelayed);
        }
        let host = strip_port(authority).ok_or(Refusal::NotRelayed)?;
        let host = host.to_ascii_lowercase();
        let org = host.strip_suffix(&self.suffix).ok_or(Refusal::NotRelayed)?;
        if !is_label(org) {
            return Err(Refusal::NotRelayed);
        }
        Ok(self.template.replacen(ORG_PLACEHOLDER, org, 1))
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
        Router::new(".wt.avarok.net", "wss://{org}.work.avarok.net/").unwrap()
    }

    #[test]
    fn a_workspace_host_maps_to_its_websocket() {
        let r = router();
        assert_eq!(
            r.upstream("acme-2.wt.avarok.net", "/").unwrap(),
            "wss://acme-2.work.avarok.net/"
        );
        assert_eq!(
            r.upstream("ACME.wt.avarok.net:443", "/").unwrap(),
            "wss://acme.work.avarok.net/"
        );
    }

    #[test]
    fn anything_else_is_not_relayed() {
        let r = router();
        for (authority, path) in [
            ("evil.example", "/"),
            ("wt.avarok.net", "/"),
            (".wt.avarok.net", "/"),
            ("a.b.wt.avarok.net", "/"),
            ("acme.wt.avarok.net.evil.example", "/"),
            ("acme.wt.avarok.net", "/other"),
            ("acme.wt.avarok.net:x", "/"),
            ("-acme.wt.avarok.net", "/"),
            ("acme_1.wt.avarok.net", "/"),
            ("[::1]:443", "/"),
            ("acme@evil.wt.avarok.net", "/"),
        ] {
            assert_eq!(
                r.upstream(authority, path),
                Err(Refusal::NotRelayed),
                "{authority} {path}"
            );
        }
        let long = format!("{}.wt.avarok.net", "a".repeat(64));
        assert_eq!(r.upstream(&long, "/"), Err(Refusal::NotRelayed));
    }

    #[test]
    fn a_template_or_suffix_that_could_misroute_is_refused_at_start() {
        assert!(Router::new("wt.avarok.net", "wss://{org}.work.avarok.net/").is_err());
        assert!(Router::new(".wt.avarok.net", "https://{org}.work.avarok.net/").is_err());
        assert!(Router::new(".wt.avarok.net", "wss://work.avarok.net/").is_err());
        assert!(Router::new(".wt.avarok.net", "wss://{org}.{org}.avarok.net/").is_err());
    }
}
