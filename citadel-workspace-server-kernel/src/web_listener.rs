//! The WebSocket listener a native server opens beside its TCP one, so a browser (which cannot
//! dial TCP) reaches it, and the URL it tells clients browsers reach it at, so an account made
//! over TCP by the installed agent can be continued in a browser after a handover.
//!
//! Configured by `[web]` in kernel.toml or by `WORKSPACE_WEB_BIND` and `WORKSPACE_WEB_ENDPOINT`
//! (both or neither; the environment wins, as for the backend, because dev and production share
//! one kernel.toml). Absent means no listener and no advertisement, said once at start. The
//! listener speaks plain `ws://`; `wss://` is the operator's TLS-terminating reverse proxy in
//! front of it, whose public URL is the one advertised. A hosted tenant's host supplies its own
//! WebSocket, so a hosted config that names `[web]` is refused.

use citadel_logging::info;
use citadel_sdk::prelude::{NetworkError, NodeBuilder, Ratchet, WebSocketEndpoint};
use serde::Deserialize;
use std::net::SocketAddr;

pub const WEB_BIND_ENV: &str = "WORKSPACE_WEB_BIND";
pub const WEB_ENDPOINT_ENV: &str = "WORKSPACE_WEB_ENDPOINT";
/// The installed agent's port: loopback only, and never this server's.
pub const AGENT_PORT: u16 = 12345;

/// `[web]` in kernel.toml. Both keys are required when the section is present.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct WebConfig {
    /// The address the WebSocket listener binds, `ip:port`.
    pub bind: String,
    /// The `ws://` or `wss://` URL browsers reach the listener at: the listener itself, or the
    /// reverse proxy in front of it.
    pub web_endpoint: String,
}

/// An environment variable's value, unless it is unset or blank.
fn set(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|v| !v.is_empty())
}

/// The listener to open and the URL to advertise.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WebListener {
    pub bind: SocketAddr,
    pub endpoint: WebSocketEndpoint,
}

/// A native server's browser listener, from the environment (both variables or neither) or else
/// `[web]`; `None` when neither names one.
pub fn native_web_listener(
    env_bind: Option<&str>,
    env_endpoint: Option<&str>,
    configured: Option<&WebConfig>,
) -> Result<Option<WebListener>, NetworkError> {
    let (bind, endpoint, source) = match (set(env_bind), set(env_endpoint), configured) {
        (Some(bind), Some(endpoint), _) => (bind.to_string(), endpoint.to_string(), "environment"),
        (None, None, Some(web)) => (web.bind.clone(), web.web_endpoint.clone(), "kernel.toml [web]"),
        (None, None, None) => return Ok(None),
        _ => {
            return Err(NetworkError::msg(format!(
                "{WEB_BIND_ENV} and {WEB_ENDPOINT_ENV} name a browser listener together: set both or neither"
            )))
        }
    };
    let bind: SocketAddr = bind
        .parse()
        .map_err(|e| NetworkError::msg(format!("{source}: bind {bind:?} is not ip:port: {e}")))?;
    if bind.port() == AGENT_PORT {
        return Err(NetworkError::msg(format!(
            "{source}: bind {bind} is the installed agent's port, which is loopback only and never a server's"
        )));
    }
    let endpoint = WebSocketEndpoint::parse(&endpoint)
        .map_err(|e| NetworkError::msg(format!("{source}: web_endpoint {endpoint:?}: {e}")))?;
    Ok(Some(WebListener { bind, endpoint }))
}

/// A hosted server's host supplies its WebSocket; it opens none of its own.
pub fn refuse_configured_web(configured: Option<&WebConfig>) -> Result<(), NetworkError> {
    match configured {
        None => Ok(()),
        Some(_) => Err(NetworkError::msg(
            "[web] is a native server's; a hosted server's host supplies its WebSocket",
        )),
    }
}

/// Opens the listener and advertises its URL, or says once that browsers cannot continue here.
pub fn apply<R: Ratchet>(builder: &mut NodeBuilder<R>, listener: Option<WebListener>) {
    match listener {
        Some(WebListener { bind, endpoint }) => {
            info!(target: "citadel", "Browser listener on ws://{bind}, advertised to clients as {endpoint}");
            let _ = builder
                .with_websocket_listener(bind)
                .with_web_endpoint(endpoint);
        }
        None => info!(
            target: "citadel",
            "No browser listener ([web] unset): browsers cannot reach this server, and an account \
             made here by the installed agent cannot be continued in a browser"
        ),
    }
}
