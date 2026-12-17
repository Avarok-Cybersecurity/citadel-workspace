//! Relay (TURN) servers a member's agent may use for peer connections.
//!
//! An agent is never configured with TURN credentials: it asks its workspace server with
//! `GetIceServers` and receives short-lived ones over its encrypted Citadel session. The server
//! mints them through whatever its host provides (a Durable Object calls Cloudflare's TURN API);
//! the long-lived API key that mints them never leaves that host.

use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// One entry of an `RTCConfiguration.iceServers` list, in the shape WebRTC takes it.
///
/// `credential` is a TURN password: it is redacted from `Debug`, since the kernel logs
/// responses at debug level.
///
/// `label`, `region` and `country` name the relay as a member's app shows it ("Avarok relay 1",
/// "US East", "US"; Cloudflare's anycast relay has a label and neither of the others). Absent from
/// an older host, and ignored by WebRTC, which takes only the three fields before them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct IceServer {
    pub urls: Vec<String>,
    pub username: Option<String>,
    #[debug(with = secret_opt_debug_fmt)]
    pub credential: Option<String>,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub label: Option<String>,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub region: Option<String>,
    /// This relay's rank among the entries: lower is preferred (ours 0, Cloudflare's 10), so an
    /// agent picks ours unless measurably slower. Absent ranks below every number.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub priority: Option<u8>,
    /// Where the relay is, ISO 3166-1 alpha-2 ("US"), as whoever lists it declares it
    /// (deploy/turn/inventory.json, or the admin's server); `None` for an anycast relay or when not
    /// given. Members are shown its flag; it is never looked up from an address.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub country: Option<String>,
}

fn secret_opt_debug_fmt(value: &Option<String>, f: &mut std::fmt::Formatter) -> std::fmt::Result {
    match value {
        Some(_) => write!(f, "Some(<redacted>)"),
        None => write!(f, "None"),
    }
}

#[cfg(test)]
mod tests {
    use super::IceServer;

    #[test]
    fn a_credential_is_never_printed() {
        let server = IceServer {
            urls: vec!["turns:turn.example:443?transport=tcp".to_string()],
            username: Some("user".to_string()),
            credential: Some("hunter2-turn-password".to_string()),
            label: None,
            region: None,
            priority: None,
            country: None,
        };
        let printed = format!("{server:?}");
        assert!(!printed.contains("hunter2"), "{printed}");
        assert!(printed.contains("<redacted>"), "{printed}");
    }

    #[test]
    fn the_relay_name_is_read_when_given_and_absent_from_an_older_host() {
        let named: IceServer = serde_json::from_value(serde_json::json!({
            "urls": ["turn:t:3478?transport=udp"], "username": "u", "credential": "c",
            "label": "Avarok relay 1", "region": "US East", "priority": 0, "country": "US",
        }))
        .unwrap();
        assert_eq!(named.label.as_deref(), Some("Avarok relay 1"));
        assert_eq!(named.region.as_deref(), Some("US East"));
        assert_eq!(named.priority, Some(0));
        assert_eq!(named.country.as_deref(), Some("US"));
        let older: IceServer = serde_json::from_value(serde_json::json!({
            "urls": ["turn:t:3478?transport=udp"], "username": "u", "credential": "c",
        }))
        .unwrap();
        assert_eq!(
            (older.label, older.region, older.priority, older.country),
            (None, None, None, None)
        );
    }
}
