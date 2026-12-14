//! Who may open a WebTransport session with this agent. Decided on the extended CONNECT,
//! before the session exists, so a refused page never becomes a connection.
//!
//! Four checks, each with its own refusal, all of which a browser satisfies without effort:
//!
//! 1. **Path.** `/citadel-agent/v1` exactly; anything else is 404. The version lets a later wire
//!    format live beside this one.
//! 2. **Authority.** `127.0.0.1:<this port>` exactly. The page dials that IP literal, the only
//!    name a certificate pinned by hash is ever presented for; no DNS name means no rebinding.
//! 3. **Origin present and not `null`.** Every browser sends the page's origin on the CONNECT
//!    (measured in Safari 27.2, Chrome 158 and Firefox 148). A missing one is not a page, and an
//!    opaque `null` is a sandboxed frame or a `file:` page, never a listed site.
//! 4. **Origin listed**, exactly (origin_policy.rs).
//!
//! As on the WebSocket, a local process can forge every header; the boundary against it is that
//! the socket is loopback-only. These checks keep other web pages out.

use crate::io_interface::origin_policy::OriginPolicy;

/// The one path a session may be opened on.
pub const SESSION_PATH: &str = "/citadel-agent/v1";

/// What the CONNECT request said, as the transport read it.
#[derive(Debug, Clone, Copy)]
pub struct ConnectRequest<'a> {
    pub authority: &'a str,
    pub path: &'a str,
    pub origin: Option<&'a str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    WrongPath,
    AuthorityNotThisListener,
    MissingOrigin,
    NullOrigin,
    OriginNotListed,
}

impl Refusal {
    pub fn reason(self) -> &'static str {
        match self {
            Refusal::WrongPath => "the session path is not the agent's",
            Refusal::AuthorityNotThisListener => {
                "the authority is not this agent's loopback listener"
            }
            Refusal::MissingOrigin => "a session request without an Origin",
            Refusal::NullOrigin => "an opaque (null) origin is never permitted",
            Refusal::OriginNotListed => "origin not permitted by this agent's allowlist",
        }
    }

    /// The HTTP status the refusal is answered with.
    pub fn is_not_found(self) -> bool {
        matches!(self, Refusal::WrongPath)
    }
}

/// Admit or refuse; on admission, the Origin the session carried (what sign-in proofs name).
pub fn admit(
    request: ConnectRequest<'_>,
    port: u16,
    origins: &OriginPolicy,
) -> Result<String, Refusal> {
    if request.path != SESSION_PATH {
        return Err(Refusal::WrongPath);
    }
    if request.authority != format!("127.0.0.1:{port}") {
        return Err(Refusal::AuthorityNotThisListener);
    }
    let origin = request.origin.ok_or(Refusal::MissingOrigin)?;
    if origin.eq_ignore_ascii_case("null") {
        return Err(Refusal::NullOrigin);
    }
    if !origins.permits(Some(origin)) {
        return Err(Refusal::OriginNotListed);
    }
    Ok(origin.to_string())
}

#[cfg(test)]
#[path = "admission_tests.rs"]
mod tests;
