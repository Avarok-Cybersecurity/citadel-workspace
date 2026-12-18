//! What a TURN server draft must be before the server stores it. Strict: anything not listed
//! here is refused. Messages name a field or a URL's position, never a host, so a refusal that
//! reaches a log or telemetry carries no address.

use crate::workspace_turn::*;
use std::net::{Ipv4Addr, Ipv6Addr};

/// Checks one URL: `turn:` or `turns:`, a hostname, an IPv4 address or a bracketed IPv6
/// address, an optional port, and optionally `?transport=udp` or `?transport=tcp` (`turns:`
/// runs over TLS, so only `tcp`). Lowercase scheme only: the agent matches it byte for byte.
pub fn validate_turn_url(url: &str) -> Result<(), &'static str> {
    let (tls, rest) = if let Some(rest) = url.strip_prefix("turns:") {
        (true, rest)
    } else if let Some(rest) = url.strip_prefix("turn:") {
        (false, rest)
    } else {
        return Err("must start with turn: or turns:");
    };
    let (authority, query) = match rest.split_once('?') {
        Some((authority, query)) => (authority, Some(query)),
        None => (rest, None),
    };
    match query {
        None | Some("transport=tcp") => {}
        Some("transport=udp") if !tls => {}
        Some("transport=udp") => return Err("turns: runs over TLS, so only ?transport=tcp"),
        Some(_) => return Err("may only end in ?transport=udp or ?transport=tcp"),
    }
    let (host, port) = split_host_port(authority)?;
    if let Some(port) = port {
        if port.is_empty() || port.len() > 5 || !port.bytes().all(|b| b.is_ascii_digit()) {
            return Err("has a port that is not a number");
        }
        if !matches!(port.parse::<u32>(), Ok(1..=65535)) {
            return Err("has a port outside 1-65535");
        }
    }
    if valid_host(host) {
        Ok(())
    } else {
        Err("has a host that is not a hostname or an IP address")
    }
}

fn split_host_port(authority: &str) -> Result<(&str, Option<&str>), &'static str> {
    if let Some(bracketed) = authority.strip_prefix('[') {
        let (inside, after) = bracketed
            .split_once(']')
            .ok_or("has an IPv6 address without its closing ]")?;
        if inside.parse::<Ipv6Addr>().is_err() {
            return Err("has a host that is not a hostname or an IP address");
        }
        return match after {
            "" => Ok(("[]", None)),
            _ => match after.strip_prefix(':') {
                Some(port) => Ok(("[]", Some(port))),
                None => Err("has text after its IPv6 address"),
            },
        };
    }
    Ok(match authority.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (authority, None),
    })
}

/// `[]` stands for a bracketed IPv6 address already checked.
fn valid_host(host: &str) -> bool {
    if host == "[]" || host.parse::<Ipv4Addr>().is_ok() {
        return true;
    }
    let host = host.strip_suffix('.').unwrap_or(host);
    if host.is_empty() || host.len() > 253 {
        return false;
    }
    let labels_ok = host.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    });
    // A dotted all-numeric name that did not parse as IPv4 (`1.2.3.999`) is not a hostname.
    let numeric = host.bytes().all(|b| b.is_ascii_digit() || b == b'.');
    labels_ok && !numeric
}

/// An ISO 3166-1 alpha-2 code's shape: two ASCII capital letters. Which codes are assigned is the
/// UI's to show (it names the country); the server only refuses what cannot be one.
pub fn is_country_code(code: &str) -> bool {
    code.len() == 2 && code.bytes().all(|b| b.is_ascii_uppercase())
}

fn text_ok(text: &str, max: usize) -> bool {
    let trimmed = text.trim();
    !trimmed.is_empty()
        && trimmed == text
        && text.chars().count() <= max
        && !text.chars().any(char::is_control)
}

fn secret_ok(text: &str, min: usize, max: usize) -> bool {
    let n = text.chars().count();
    (min..=max).contains(&n) && !text.chars().any(char::is_control)
}

/// Checks a draft against the kind of credential it will hold: its own, or (editing without new
/// ones) the stored kind. `None` for both is an add without credentials.
pub fn validate_turn_draft(
    draft: &WorkspaceTurnServerDraft,
    stored_kind: Option<WorkspaceTurnCredentialKind>,
) -> Result<(), String> {
    if !text_ok(&draft.label, MAX_TURN_LABEL_CHARS) {
        return Err(format!(
            "label: 1 to {MAX_TURN_LABEL_CHARS} characters, no leading or trailing spaces"
        ));
    }
    if let Some(region) = &draft.region {
        if !text_ok(region, MAX_TURN_REGION_CHARS) {
            return Err(format!(
                "region: 1 to {MAX_TURN_REGION_CHARS} characters, no leading or trailing spaces, or none"
            ));
        }
    }
    if let Some(country) = &draft.country {
        if !is_country_code(country) {
            return Err(
                "country: two capital letters, an ISO 3166-1 alpha-2 code (e.g. DE), or none"
                    .to_string(),
            );
        }
    }
    if draft.urls.is_empty() || draft.urls.len() > MAX_TURN_URLS {
        return Err(format!("urls: 1 to {MAX_TURN_URLS} URLs"));
    }
    for (i, url) in draft.urls.iter().enumerate() {
        validate_turn_url(url).map_err(|why| format!("URL {} {why}", i + 1))?;
    }
    if let Some(credentials) = &draft.credentials {
        validate_credentials(credentials)?;
    }
    let kind = draft
        .credentials
        .as_ref()
        .map(WorkspaceTurnCredentials::kind)
        .or(stored_kind)
        .ok_or("credentials: required for a new server")?;
    match (kind, draft.credential_lifetime_secs) {
        (WorkspaceTurnCredentialKind::SharedSecret, Some(secs))
            if (MIN_TURN_REST_LIFETIME_SECS..=MAX_TURN_REST_LIFETIME_SECS).contains(&secs) =>
        {
            Ok(())
        }
        (WorkspaceTurnCredentialKind::SharedSecret, _) => Err(format!(
            "credential lifetime: {MIN_TURN_REST_LIFETIME_SECS} to {MAX_TURN_REST_LIFETIME_SECS} \
             seconds for a shared secret"
        )),
        (WorkspaceTurnCredentialKind::Static, None) => Ok(()),
        (WorkspaceTurnCredentialKind::Static, Some(_)) => {
            Err("credential lifetime: only a shared secret has one".to_string())
        }
    }
}

fn validate_credentials(credentials: &WorkspaceTurnCredentials) -> Result<(), String> {
    match credentials {
        WorkspaceTurnCredentials::SharedSecret { secret } => {
            if !secret_ok(
                secret,
                MIN_TURN_SHARED_SECRET_CHARS,
                MAX_TURN_SHARED_SECRET_CHARS,
            ) {
                return Err(format!(
                    "shared secret: {MIN_TURN_SHARED_SECRET_CHARS} to \
                     {MAX_TURN_SHARED_SECRET_CHARS} characters"
                ));
            }
        }
        WorkspaceTurnCredentials::Static { username, password } => {
            if !text_ok(username, MAX_TURN_USERNAME_CHARS) {
                return Err(format!(
                    "username: 1 to {MAX_TURN_USERNAME_CHARS} characters"
                ));
            }
            if !secret_ok(password, MIN_TURN_PASSWORD_CHARS, MAX_TURN_PASSWORD_CHARS) {
                return Err(format!(
                    "password: {MIN_TURN_PASSWORD_CHARS} to {MAX_TURN_PASSWORD_CHARS} characters"
                ));
            }
        }
    }
    Ok(())
}
