//! Which of our relays a member's agent may try WebTransport through, as its workspace server
//! chooses it (owner, 2026-12-18: the server picks by health and load from its relay inventory).
//!
//! The agent connects over the WebSocket first and is fully usable there. It asks for a route
//! afterwards (`WorkspaceTurnRequest::WebTransportRoute`), measures the path in the background, and
//! moves a live session onto it only once reattach v3 exists. Nothing here is a credential.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// One relay's WebTransport edge, for one member.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WebTransportRoute {
    /// The relay's id in deploy/turn/inventory.json ("turn1").
    pub relay_id: String,
    /// The relay's own host, as its TURN URLs name it ("turn1.avarok.net"): the agent draws the
    /// WebTransport edge on the relay node that has this address.
    pub relay_host: String,
    /// The session URL that carries this workspace: `https://<relay>.wt.avarok.net/t/<slug>`.
    pub url: String,
    /// The measuring URL: an echo on the edge itself, which never dials the workspace.
    pub probe_url: String,
    /// What the agent needs to trust the edge's certificate.
    pub trust: WebTransportTrust,
    /// What a member's app calls the relay, as for TURN ("Avarok relay 1", "US East", "US").
    pub label: String,
    pub region: String,
    pub country: String,
}

/// How an edge's certificate is checked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum WebTransportTrust {
    /// A WebPKI certificate for the URL's host (ours: Let's Encrypt, DNS-01).
    #[serde(rename = "webpki")]
    WebPki,
    /// A short-lived self-signed certificate pinned by its SHA-256 (plan D4), base64.
    CertificateHashes { sha256: Vec<String> },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_route_reads_what_the_durable_object_writes() {
        // deploy/tenant-worker's wtRoute(memberId) answer, verbatim.
        let json = r#"{"relay_id":"turn1","relay_host":"turn1.avarok.net",
            "url":"https://turn1.wt.avarok.net/t/acme","probe_url":"https://turn1.wt.avarok.net/probe",
            "trust":{"kind":"webpki"},"label":"Avarok relay 1","region":"US East","country":"US"}"#;
        let route: WebTransportRoute = serde_json::from_str(json).unwrap();
        assert_eq!(route.trust, WebTransportTrust::WebPki);
        assert_eq!(route.relay_host, "turn1.avarok.net");
        let pinned: WebTransportTrust =
            serde_json::from_str(r#"{"kind":"certificate_hashes","sha256":["AA=="]}"#).unwrap();
        assert_eq!(
            pinned,
            WebTransportTrust::CertificateHashes {
                sha256: vec!["AA==".into()]
            }
        );
        assert!(serde_json::from_str::<WebTransportTrust>(r#"{"kind":"any"}"#).is_err());
    }
}
