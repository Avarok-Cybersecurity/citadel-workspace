//! What a `Register` request's `server_addr` names.
//!
//! Three shapes arrive from the UI:
//!
//! - `ws://…` / `wss://…`: a server reached by WebSocket URL, dialled as given.
//! - `<org><suffix>` with no port, `<suffix>` being this agent's configured
//!   [`TenantHostSuffix`] (`.work.avarok.net` in production): a hosted workspace, a Cloudflare
//!   Worker behind the edge on 443, which has no port of its own; dialled as `wss://<host>/`.
//! - anything else (`host:port`, `ip:port`): a server with a socket of its own, resolved and
//!   dialled over TCP exactly as before.

use crate::tenant_host::TenantHostSuffix;
use citadel_sdk::prelude::{WebSocketEndpoint, WebTransportEndpoint};

/// The hosted workspaces the WebTransport edge relays (R6): production's, one label under this.
/// A fact about the edge, not about the agent's deployment, so it is not the configured
/// [`TenantHostSuffix`]: an agent of another deployment is never routed to this edge for its
/// own workspaces.
const EDGE_TENANT_SUFFIX: &str = ".work.avarok.net";

/// Where a hosted workspace also answers WebTransport: the edge that relays it to the workspace's
/// WebSocket (R6). The edge's hostnames and hosting are an open owner decision (D1), so this names
/// no deployed edge yet, and no agent is given routes built from it until one is.
const TENANT_WEBTRANSPORT_SUFFIX: &str = ".wt.avarok.net";

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ServerAddress {
    WebSocket(WebSocketEndpoint),
    HostPort(String),
}

pub(crate) fn classify(input: &str, tenants: &TenantHostSuffix) -> Result<ServerAddress, String> {
    let lower = input.trim().to_ascii_lowercase();
    if !is_websocket_url(&lower) && tenants.tenant_label(&lower).is_some() {
        return WebSocketEndpoint::parse(&format!("wss://{lower}/"))
            .map(ServerAddress::WebSocket)
            .map_err(|err| err.into_string());
    }
    explicit(input)
}

/// A `ws://`/`wss://` URL as given, anything else as `host:port`: the shapes that name their
/// transport themselves, which no tenant suffix changes.
pub(crate) fn explicit(input: &str) -> Result<ServerAddress, String> {
    let trimmed = input.trim();
    if is_websocket_url(&trimmed.to_ascii_lowercase()) {
        return WebSocketEndpoint::parse(trimmed)
            .map(ServerAddress::WebSocket)
            .map_err(|err| err.into_string());
    }
    Ok(ServerAddress::HostPort(trimmed.to_string()))
}

fn is_websocket_url(lower: &str) -> bool {
    lower.starts_with("ws://") || lower.starts_with("wss://")
}

/// The one form a configured dial address is written in: a `ws://`/`wss://` URL as
/// `WebSocketEndpoint` renders it, or a lowercase `host:port` with its port. Accepted only when
/// `server_host::from_typed` accepts it, as a `Register` checks it before dialling, and only when
/// written in that form already. A bare tenant host is never one (it names no transport), so
/// this needs no tenant suffix.
pub(crate) fn dial_form(input: &str) -> Result<String, String> {
    let address = explicit(input)?;
    crate::kernel::server_host::from_typed(&address)?;
    let form = match &address {
        ServerAddress::WebSocket(endpoint) => endpoint.to_string(),
        ServerAddress::HostPort(host_port) => {
            let has_port = host_port
                .rsplit_once(':')
                .is_some_and(|(_, port)| port.parse::<u16>().is_ok());
            if !has_port {
                return Err(format!(
                    "{input:?} names no port: a server dialled over TCP needs one"
                ));
            }
            host_port.to_ascii_lowercase()
        }
    };
    if form != input {
        return Err(format!("{input:?} is not in its canonical form {form:?}"));
    }
    Ok(form)
}

/// The WebTransport route of the server known by `endpoint`: a hosted workspace the edge relays,
/// at `https://<org>.wt.avarok.net/` for `wss://<org>.work.avarok.net/`. Any other server has
/// none, and is dialled by its WebSocket alone.
pub(crate) fn webtransport_route(endpoint: &WebSocketEndpoint) -> Option<WebTransportEndpoint> {
    let host = endpoint
        .as_str()
        .strip_prefix("wss://")?
        .strip_suffix('/')?;
    let org = host.strip_suffix(EDGE_TENANT_SUFFIX)?;
    if !crate::tenant_host::is_label(org) {
        return None;
    }
    WebTransportEndpoint::parse(&format!("https://{org}{TENANT_WEBTRANSPORT_SUFFIX}/")).ok()
}

#[cfg(test)]
mod tests {
    use super::{webtransport_route, ServerAddress, TenantHostSuffix};
    use citadel_sdk::prelude::WebSocketEndpoint;

    fn classify(input: &str) -> Result<ServerAddress, String> {
        super::classify(input, &crate::tenant_host::for_tests())
    }

    fn route_of(url: &str) -> Option<String> {
        webtransport_route(&WebSocketEndpoint::parse(url).unwrap()).map(|r| r.to_string())
    }

    #[test]
    fn a_hosted_workspace_has_its_edges_webtransport_route() {
        assert_eq!(
            route_of("wss://acme-2.work.avarok.net/").as_deref(),
            Some("https://acme-2.wt.avarok.net/")
        );
    }

    #[test]
    fn no_other_server_has_a_webtransport_route() {
        for url in [
            "ws://acme.work.avarok.net/",
            "wss://acme.work.avarok.net/other",
            "wss://acme.work.avarok.net:8443/",
            "wss://a.b.work.avarok.net/",
            "wss://acme.work.avarok.net.evil.com/",
            "wss://self-hosted.example.com/",
            "ws://127.0.0.1:12349/",
        ] {
            assert_eq!(route_of(url), None, "{url}");
        }
    }

    fn websocket(input: &str) -> String {
        match classify(input).unwrap() {
            ServerAddress::WebSocket(endpoint) => endpoint.to_string(),
            other => panic!("{input:?} should be a WebSocket endpoint, was {other:?}"),
        }
    }

    #[test]
    fn a_bare_tenant_host_is_dialled_over_wss() {
        assert_eq!(
            websocket("acme.work.avarok.net"),
            "wss://acme.work.avarok.net/"
        );
        assert_eq!(
            websocket(" Acme-2.WORK.avarok.net "),
            "wss://acme-2.work.avarok.net/"
        );
    }

    #[test]
    fn websocket_urls_are_dialled_as_given() {
        assert_eq!(
            websocket("ws://localhost:8787/acme"),
            "ws://localhost:8787/acme"
        );
        assert_eq!(
            websocket("wss://acme.work.avarok.net/"),
            "wss://acme.work.avarok.net/"
        );
    }

    #[test]
    fn everything_else_is_host_port_as_before() {
        for input in [
            "127.0.0.1:12349",
            "citadel.avarok.net:12400",
            "acme.work.avarok.net:12400",
            "work.avarok.net",
            "a.b.work.avarok.net",
            "acme.work.avarok.net.evil.com",
            "-acme.work.avarok.net",
        ] {
            assert_eq!(
                classify(input).unwrap(),
                ServerAddress::HostPort(input.to_string()),
                "{input:?}"
            );
        }
    }

    #[test]
    fn a_malformed_websocket_url_is_refused_not_dialled_over_tcp() {
        assert!(classify("wss://").is_err());
        assert!(classify("wss://user:pw@acme.work.avarok.net/").is_err());
    }

    #[test]
    fn a_staging_tenant_host_is_hosted_only_under_the_staging_suffix() {
        let staging = TenantHostSuffix::parse(".staging.avarok.net").unwrap();
        assert_eq!(
            super::classify("acme.staging.avarok.net", &staging).unwrap(),
            ServerAddress::WebSocket(
                WebSocketEndpoint::parse("wss://acme.staging.avarok.net/").unwrap()
            )
        );
        assert_eq!(
            classify("acme.staging.avarok.net").unwrap(),
            ServerAddress::HostPort("acme.staging.avarok.net".to_string())
        );
        assert_eq!(
            super::classify("acme.work.avarok.net", &staging).unwrap(),
            ServerAddress::HostPort("acme.work.avarok.net".to_string())
        );
    }

    #[test]
    fn a_staging_workspace_is_never_routed_to_the_edge() {
        assert_eq!(route_of("wss://acme.staging.avarok.net/"), None);
    }
}
