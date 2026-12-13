//! The pop-up link (contract §2.1): the app builds it, the kernel parses it. Exactly the listed
//! parameters, each once; anything else is refused, so nothing unvetted rides along.

use super::form::{form_decode, form_encode};
use super::grants::{parse_grant_list, Grant, GrantError};
use super::handles::HandleKind;
use super::pkce::check_challenge_shape;
use super::CHALLENGE_METHOD;
use std::collections::BTreeSet;
use std::fmt;

/// Where the pop-up answers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReturnTarget {
    /// `postMessage` to the opener, which must be at this exact origin.
    WebMessage { origin: String },
    /// Navigate to this exactly registered redirect URI.
    Query { redirect_uri: String },
}

impl ReturnTarget {
    /// The origin the answer goes to.
    pub fn origin(&self) -> Option<String> {
        match self {
            Self::WebMessage { origin } => Some(origin.clone()),
            Self::Query { redirect_uri } => origin_of_redirect(redirect_uri),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthorizeRequest {
    pub client_id: String,
    pub grants: BTreeSet<Grant>,
    pub code_challenge: String,
    pub state: String,
    pub nonce: String,
    pub target: ReturnTarget,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthorizeError {
    /// The reason code `invalid_request`, with what was wrong (never shown to the app's user as is).
    InvalidRequest(String),
    InvalidGrantId(GrantError),
    UnsupportedChallengeMethod,
}

impl fmt::Display for AuthorizeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidRequest(why) => write!(f, "invalid_request: {why}"),
            Self::InvalidGrantId(why) => write!(f, "invalid_grant_id: {why}"),
            Self::UnsupportedChallengeMethod => f.write_str("unsupported_challenge_method"),
        }
    }
}

impl std::error::Error for AuthorizeError {}

impl AuthorizeError {
    /// The contract's reason code.
    pub fn code(&self) -> super::ReasonCode {
        match self {
            Self::InvalidRequest(_) => super::ReasonCode::InvalidRequest,
            Self::InvalidGrantId(_) => super::ReasonCode::InvalidGrantId,
            Self::UnsupportedChallengeMethod => super::ReasonCode::UnsupportedChallengeMethod,
        }
    }
}

fn bad(why: impl Into<String>) -> AuthorizeError {
    AuthorizeError::InvalidRequest(why.into())
}

/// Whether `origin` is exactly `https://host[:port]`, lower case, with no default port, path,
/// userinfo or trailing slash.
pub fn is_exact_origin(origin: &str) -> bool {
    let Some(rest) = origin.strip_prefix("https://") else {
        return false;
    };
    let (host, port) = match rest.rsplit_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (rest, None),
    };
    let host_ok = !host.is_empty()
        && host.len() <= 253
        && host
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
        && !host.starts_with(['.', '-'])
        && !host.ends_with(['.', '-']);
    let port_ok = port.is_none_or(|p| {
        !p.is_empty() && !p.starts_with('0') && p.parse::<u16>().is_ok_and(|n| n != 443)
    });
    host_ok && port_ok
}

/// The origin of an exact https redirect URI (a path, no fragment, no userinfo), or `None`.
pub fn origin_of_redirect(uri: &str) -> Option<String> {
    let rest = uri.strip_prefix("https://")?;
    let slash = rest.find('/')?;
    let origin = format!("https://{}", &rest[..slash]);
    let path = &rest[slash..];
    let path_ok = !path.contains(['#', ' ', '\\']) && path.len() <= 512;
    (is_exact_origin(&origin) && path_ok).then_some(origin)
}

fn state_like(text: &str) -> bool {
    (16..=64).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

impl AuthorizeRequest {
    /// The link's query string (no `?`), parameters in contract order.
    pub fn to_query(&self) -> String {
        let grants: Vec<&str> = self.grants.iter().map(|g| g.id()).collect();
        let grants = grants.join(" ");
        let (mode, key, value) = match &self.target {
            ReturnTarget::WebMessage { origin } => ("web_message", "origin", origin.as_str()),
            ReturnTarget::Query { redirect_uri } => {
                ("query", "redirect_uri", redirect_uri.as_str())
            }
        };
        form_encode(&[
            ("client_id", &self.client_id),
            ("grants", &grants),
            ("code_challenge", &self.code_challenge),
            ("code_challenge_method", CHALLENGE_METHOD),
            ("state", &self.state),
            ("nonce", &self.nonce),
            ("response_mode", mode),
            (key, value),
        ])
    }

    /// Parses a query string (no `?`) strictly.
    pub fn parse(query: &str) -> Result<Self, AuthorizeError> {
        let mut map = form_decode(query).map_err(|e| bad(e.to_string()))?;
        let mut take = |key: &str| map.remove(key);
        let client_id = take("client_id").ok_or_else(|| bad("client_id is missing"))?;
        let grants = match (take("grants"), take("scope")) {
            (Some(g), None) | (None, Some(g)) => g,
            (Some(_), Some(_)) => return Err(bad("grants and scope are both present")),
            (None, None) => return Err(bad("grants is missing")),
        };
        let code_challenge =
            take("code_challenge").ok_or_else(|| bad("code_challenge is missing"))?;
        let method =
            take("code_challenge_method").ok_or_else(|| bad("code_challenge_method is missing"))?;
        let state = take("state").ok_or_else(|| bad("state is missing"))?;
        let nonce = take("nonce").ok_or_else(|| bad("nonce is missing"))?;
        let mode = take("response_mode").ok_or_else(|| bad("response_mode is missing"))?;
        let target = match (mode.as_str(), take("origin"), take("redirect_uri")) {
            ("web_message", Some(origin), None) if is_exact_origin(&origin) => {
                ReturnTarget::WebMessage { origin }
            }
            ("query", None, Some(uri)) if origin_of_redirect(&uri).is_some() => {
                ReturnTarget::Query { redirect_uri: uri }
            }
            _ => {
                return Err(bad(
                    "response_mode needs exactly its own exact https target",
                ))
            }
        };
        if let Some(extra) = map.keys().next() {
            return Err(bad(format!("`{extra}` is not a parameter")));
        }
        if !HandleKind::ClientId.matches(&client_id) {
            return Err(bad("client_id is malformed"));
        }
        if method != CHALLENGE_METHOD {
            return Err(AuthorizeError::UnsupportedChallengeMethod);
        }
        check_challenge_shape(&code_challenge).map_err(|e| bad(e.to_string()))?;
        if !state_like(&state) || !state_like(&nonce) {
            return Err(bad("state and nonce are 16 to 64 base64url characters"));
        }
        let grants = parse_grant_list(&grants).map_err(AuthorizeError::InvalidGrantId)?;
        Ok(Self {
            client_id,
            grants,
            code_challenge,
            state,
            nonce,
            target,
        })
    }
}

#[cfg(test)]
#[path = "authorize_tests.rs"]
mod tests;
