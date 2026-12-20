//! WebTransport, stable first (owner, 2026-12-18): a session connects over the WebSocket and is
//! fully usable there. Afterwards, in the background, the agent asks its workspace server which
//! relay's WebTransport edge to use (the server chooses by health and load), measures that path,
//! and reports it to the network view as a standby path. `Upgrade` then moves the live session
//! onto that path once it measures good, through reattach v3's Migrate (`seam`, `upgrade`), and
//! back to its WebSocket when it degrades.
//!
//! Whether any of this runs is the binary's REQUIRED setting `WebTransportUpgrade` (no default):
//! `Off` asks nothing and dials nothing. The question's encoding is the workspace protocol's, so
//! the agent binary supplies it (`WebTransportRouteCodec`), as it does for the workspace's relays.

pub mod carrier;
pub mod measure;
pub mod policy;
#[cfg(not(target_arch = "wasm32"))]
pub mod probe_native;
#[cfg(all(test, not(target_arch = "wasm32")))]
mod probe_native_tests;
pub mod seam;
mod standby;
#[cfg(test)]
mod tests;
mod upgrade;
#[cfg(test)]
mod upgrade_tests;

pub use measure::{Measured, ProbeFailure, ProbeOutcome, ProbeSamples, ProbeStage};
pub use policy::{UpgradePolicy, AGENT_UPGRADE_POLICY};
pub use standby::{StandbyView, WebTransportStandby};

use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use futures::future::BoxFuture;
use std::str::FromStr;
use std::sync::Arc;

impl<T: IOInterface, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// What this agent does with the WebTransport route a session's server offers: the binary's
    /// required setting. `Off` asks nothing and dials nothing; `Measure` asks over `codec`,
    /// measures with `prober`, and reports a standby path, never switching; `Upgrade` also moves
    /// the session onto it, and back, under its policy.
    pub fn with_web_transport(
        mut self,
        upgrade: WebTransportUpgrade,
        codec: Arc<dyn WebTransportRouteCodec>,
        prober: Arc<dyn WebTransportProber>,
    ) -> Self {
        let policy = match upgrade {
            WebTransportUpgrade::Off => {
                self.web_transport = None;
                return self;
            }
            WebTransportUpgrade::Measure => None,
            WebTransportUpgrade::Upgrade(policy) => Some(policy),
        };
        self.web_transport = Some(Arc::new(WebTransportStandby::new(codec, prober, policy)));
        self
    }
}

/// What the agent does with a WebTransport route its server offers. Required: every binary
/// states it, and production states `Off` until the edge is live.
#[derive(Debug, Clone, PartialEq)]
pub enum WebTransportUpgrade {
    /// Ask nothing, dial nothing (what `NO_WEBTRANSPORT_UNTIL_THE_EDGE` meant).
    Off,
    /// Ask for a route and measure it; report it as a standby path. Never switch the session.
    Measure,
    /// Measure it, and move the live session onto it while it is good (stable first: the
    /// session starts on its WebSocket), under this policy.
    Upgrade(UpgradePolicy),
}

impl FromStr for WebTransportUpgrade {
    type Err = String;
    fn from_str(value: &str) -> Result<Self, String> {
        match value {
            "off" => Ok(Self::Off),
            "measure" => Ok(Self::Measure),
            "upgrade" => Ok(Self::Upgrade(AGENT_UPGRADE_POLICY)),
            other => Err(format!(
                "WebTransport upgrade is off, measure or upgrade, not {other:?}"
            )),
        }
    }
}

pub const WEBTRANSPORT_FLAG: &str = "--webtransport";
pub const WEBTRANSPORT_ENV: &str = "INTERNAL_SERVICE_WEBTRANSPORT";

/// The setting from env + CLI: the variable over the flag, an empty string as unset, as for the
/// other required settings. No value is refused: there is no default. Pure: no I/O.
pub fn resolve(env: Option<&str>, cli: Option<&str>) -> Result<WebTransportUpgrade, String> {
    let spec = env
        .filter(|s| !s.is_empty())
        .or(cli.filter(|s| !s.is_empty()))
        .ok_or_else(|| {
            format!(
                "no {WEBTRANSPORT_FLAG} configured (whether to measure, or move onto, the WebTransport path                  the workspace server offers). Pass {WEBTRANSPORT_FLAG} off|measure|upgrade, or set                  {WEBTRANSPORT_ENV}."
            )
        })?;
    spec.trim()
        .parse()
        .map_err(|why| format!("invalid {WEBTRANSPORT_FLAG} / {WEBTRANSPORT_ENV}: {why}"))
}

/// The relay edge the server chose for this session (the workspace protocol's
/// `WebTransportRoute`, mirrored across the crate boundary as `IceServer` is).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebTransportRoute {
    pub relay_id: String,
    /// The relay's own host, as its TURN URLs name it: the node the edge is drawn on.
    pub relay_host: String,
    pub url: String,
    /// An echo on the edge itself; measuring never dials the workspace.
    pub probe_url: String,
    pub trust: WebTransportTrust,
    pub label: String,
    pub region: String,
    pub country: String,
}

impl WebTransportRoute {
    /// The probe URL's host and port (443 unless it names one).
    pub fn edge_authority(&self) -> Option<(String, u16)> {
        let rest = self.probe_url.strip_prefix("https://")?;
        let authority = rest.split('/').next()?;
        let (host, port) = match authority.rsplit_once(':') {
            Some((host, port)) => (host, port.parse().ok()?),
            None => (authority, 443),
        };
        (!host.is_empty() && !host.starts_with('[')).then(|| (host.to_ascii_lowercase(), port))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebTransportTrust {
    /// A WebPKI certificate for the URL's host.
    WebPki,
    /// A self-signed certificate pinned by SHA-256 (base64), plan D4.
    CertificateHashes(Vec<String>),
}

/// What a server frame says to this module.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RouteSignal {
    Unrelated,
    Answer {
        tag: u64,
        route: Option<Box<WebTransportRoute>>,
        reason: Option<String>,
    },
}

/// The workspace protocol's question and answer, supplied by the agent binary.
pub trait WebTransportRouteCodec: Send + Sync {
    fn route_query(&self, tag: u64) -> Result<Vec<u8>, String>;
    fn classify(&self, frame: &[u8]) -> RouteSignal;
}

/// Measures one route's probe URL: the I/O half (`probe_native` natively).
pub trait WebTransportProber: Send + Sync {
    fn probe(&self, route: WebTransportRoute) -> BoxFuture<'static, ProbeOutcome>;
}
