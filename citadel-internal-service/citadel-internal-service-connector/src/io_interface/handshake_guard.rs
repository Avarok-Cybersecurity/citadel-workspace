//! Who may complete a WebSocket handshake with this agent: the checks run on the HTTP upgrade
//! request, before any connection exists, so a refused caller never reaches `handle_request`.
//!
//! Three arrivals use them:
//! - **Native** (permanent): plain ws on TCP 127.0.0.1 for the menu-bar app's own clients. A
//!   request carrying ANY Origin is refused: browsers always send one on a WebSocket, so no page
//!   reaches the agent this way. Hosted pages use WebTransport, whose session request has its own
//!   checks (webtransport/admission.rs).
//! - **Bridge** (transitional): the legacy wss bridge (legacy_wss_bridge.rs) that UIs and agents
//!   in the field still dial, on the same port, told apart by the TLS record's first byte.
//! - **Plain**: `--no-tls`, plain ws behind the dev container's same-origin proxy.
//!
//! The checks, each with its own refusal:
//!
//! 1. **Host.** The request must name this machine's loopback listener: `127.0.0.1:<port>`,
//!    `localhost:<port>`, `[::1]:<port>`, or a loopback origin's authority that a same-origin
//!    proxy forwards as Host (vite, the dev nginx). A DNS-rebound `evil.example` sends a Host
//!    and an Origin that agree with each other, so only pinning Host to loopback names defeats
//!    it. Over the bridge the Host is the bridge certificate's name instead.
//! 2. **No null or missing Origin from a browser.** A sandboxed iframe or a `file:` page sends
//!    `Origin: null`; a browser always sends some Origin on a WebSocket, so one carrying Fetch
//!    Metadata (`Sec-Fetch-*`) or a browser user agent without any is not a page we listed.
//!    A native client (the menu-bar app) sends neither marker and stays admitted, as before:
//!    see origin_policy.rs on why a local process is out of this control's scope.
//! 3. **Origin allowlist**, exact (origin_policy.rs).

use crate::io_interface::origin_policy::OriginPolicy;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::{HeaderMap, StatusCode};

/// Which transport the upgrade request arrived over.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arrival {
    /// `--no-tls`: the dev container's same-origin proxy forwards pages here.
    Plain,
    /// Plain ws on the loopback listener: native clients only, never a page.
    Native,
    /// TLS under the bridge's certificate (legacy_wss_bridge.rs). Removed with the bridge.
    Bridge,
}

/// The Host values each transport accepts, fixed when the listener binds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostPolicy {
    native: Vec<String>,
    plain: Vec<String>,
    bridge: Option<String>,
}

/// The names a browser and the OS agree mean this machine, and nothing else.
const LOOPBACK_NAMES: [&str; 3] = ["127.0.0.1", "localhost", "[::1]"];

impl HostPolicy {
    /// `port` is the listener's bound port; `bridge_name` the legacy wss bridge certificate's name.
    pub fn for_listener(port: u16, origins: &OriginPolicy, bridge_name: Option<&str>) -> Self {
        let native: Vec<String> = LOOPBACK_NAMES
            .iter()
            .map(|name| format!("{name}:{port}"))
            .collect();
        let mut plain = native.clone();
        if let OriginPolicy::Allow(listed) = origins {
            plain.extend(listed.iter().filter_map(|o| loopback_authority(o)));
        }
        Self {
            native,
            plain,
            bridge: bridge_name.map(|name| format!("{}:{port}", name.to_ascii_lowercase())),
        }
    }

    pub fn permits(&self, arrival: Arrival, host: Option<&str>) -> bool {
        let Some(host) = host.map(str::to_ascii_lowercase) else {
            return false;
        };
        match arrival {
            Arrival::Plain => self.plain.contains(&host),
            Arrival::Native => self.native.contains(&host),
            Arrival::Bridge => self.bridge.as_deref() == Some(host.as_str()),
        }
    }
}

/// `http://localhost:5291` → `localhost:5291`: the Host a same-origin proxy forwards. Only for
/// loopback hosts, so a listed public origin never becomes an accepted Host.
fn loopback_authority(origin: &str) -> Option<String> {
    let authority = origin.split_once("://")?.1.to_ascii_lowercase();
    let host = match authority.rsplit_once(':') {
        Some((host, port)) if !host.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => host,
        _ => authority.as_str(),
    };
    LOOPBACK_NAMES.contains(&host).then_some(authority)
}

/// Why a handshake was refused; each check has its own, so the log names which one fired.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    HostNotThisListener,
    NullOrigin,
    BrowserWithoutOrigin,
    OriginNotListed,
    /// A request with an Origin on the native path: a page, which must use WebTransport.
    OriginOnNativePath,
}

impl Refusal {
    fn reason(self) -> &'static str {
        match self {
            Refusal::HostNotThisListener => "Host is not this agent's loopback listener",
            Refusal::NullOrigin => "an opaque (null) origin is never permitted",
            Refusal::BrowserWithoutOrigin => "a browser handshake without an Origin",
            Refusal::OriginNotListed => "origin not permitted by this agent's allowlist",
            Refusal::OriginOnNativePath => {
                "a request with an Origin on the native path (pages reach the agent over WebTransport)"
            }
        }
    }
}

fn header<'h>(headers: &'h HeaderMap, name: &str) -> Option<&'h str> {
    // Not valid UTF-8 is present-and-unrecognised, never absent.
    headers
        .get(name)
        .map(|value| value.to_str().unwrap_or("<invalid>"))
}

/// A request a browser made: Fetch Metadata, or a browser's user agent.
fn from_a_browser(headers: &HeaderMap) -> bool {
    headers.keys().any(|k| k.as_str().starts_with("sec-fetch-"))
        || header(headers, "user-agent").is_some_and(|ua| ua.starts_with("Mozilla/"))
}

/// Admit or refuse; on admission, the Origin the handshake carried (what sign-in proofs name).
pub fn admit(
    headers: &HeaderMap,
    arrival: Arrival,
    origins: &OriginPolicy,
    hosts: &HostPolicy,
) -> Result<Option<String>, Refusal> {
    if !hosts.permits(arrival, header(headers, "host")) {
        return Err(Refusal::HostNotThisListener);
    }
    let origin = header(headers, "origin");
    if arrival == Arrival::Native {
        // Only a client that is not a browser: no Origin at all, and no browser markers.
        if origin.is_some() {
            return Err(Refusal::OriginOnNativePath);
        }
        if from_a_browser(headers) {
            return Err(Refusal::BrowserWithoutOrigin);
        }
        return Ok(None);
    }
    if let OriginPolicy::Allow(_) = origins {
        match origin {
            Some(o) if o.eq_ignore_ascii_case("null") => return Err(Refusal::NullOrigin),
            None if from_a_browser(headers) => return Err(Refusal::BrowserWithoutOrigin),
            _ => {}
        }
    }
    if !origins.permits(origin) {
        return Err(Refusal::OriginNotListed);
    }
    Ok(origin.map(str::to_string))
}

/// `admit` as tungstenite's handshake callback: a refusal is an HTTP 403 and no WebSocket.
// The Err type is fixed by tungstenite's callback trait; it cannot be boxed.
#[allow(clippy::result_large_err)]
pub(crate) fn handshake_check<'a>(
    origins: &'a OriginPolicy,
    hosts: &'a HostPolicy,
    arrival: Arrival,
    seen: &'a mut Option<String>,
) -> impl FnOnce(&Request, Response) -> Result<Response, ErrorResponse> + 'a {
    move |request: &Request, response: Response| match admit(
        request.headers(),
        arrival,
        origins,
        hosts,
    ) {
        Ok(origin) => {
            *seen = origin;
            Ok(response)
        }
        Err(refusal) => {
            log::warn!(
                target: "citadel",
                "WebSocket handshake REFUSED ({:?}): {}; Host {:?}, Origin {:?}",
                arrival,
                refusal.reason(),
                header(request.headers(), "host").unwrap_or("<none>"),
                header(request.headers(), "origin").unwrap_or("<none>"),
            );
            let mut refused = ErrorResponse::new(Some(refusal.reason().to_string()));
            *refused.status_mut() = StatusCode::FORBIDDEN;
            Err(refused)
        }
    }
}

#[cfg(test)]
#[path = "handshake_guard_tests.rs"]
mod tests;
