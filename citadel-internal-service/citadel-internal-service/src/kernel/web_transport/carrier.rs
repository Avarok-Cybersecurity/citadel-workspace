//! The links a session moves between under `WebTransportUpgrade::Upgrade`, and the kernel's
//! Migrate that moves it: `NodeRequest::MigrateSession`, answered by `NodeResult::Migrate`.

use super::seam::{ResumableLink, SessionMigrator};
use super::{WebTransportRoute, WebTransportTrust};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{
    MigrateFailure, MigratePath, MigrateResult, MigrateSession, NodeRequest, NodeResult,
    ProtocolRemoteExt, Ratchet, ServerProbeOutcome, WebTransportEndpoint, WebTransportPath,
    WebTransportPathTrust, WebTransportTimings,
};
use futures::future::BoxFuture;
use futures::{FutureExt, StreamExt};
use std::time::Duration;

/// The relay edge the session's server chose: one stream of a WebTransport session at the
/// route's URL, which the edge forwards to the server's WebSocket.
pub struct EdgeLink {
    route: WebTransportRoute,
    path: WebTransportPath,
}

impl EdgeLink {
    /// `Err` when the route's URL or pinned hashes cannot be dialled.
    pub fn new(route: WebTransportRoute, timings: WebTransportTimings) -> Result<Self, String> {
        let endpoint = WebTransportEndpoint::parse(&route.url)
            .map_err(|e| format!("the route's URL cannot be dialled: {e}"))?;
        let trust = match &route.trust {
            WebTransportTrust::WebPki => WebTransportPathTrust::WebPki,
            WebTransportTrust::CertificateHashes(hashes) => {
                WebTransportPathTrust::CertificateHashes(pinned_hashes(hashes)?)
            }
        };
        let path = WebTransportPath {
            endpoint,
            trust,
            timings,
        };
        Ok(Self { route, path })
    }
}

impl ResumableLink for EdgeLink {
    fn describe(&self) -> String {
        format!("WebTransport via {}", self.route.label)
    }

    fn path(&self) -> MigratePath {
        MigratePath::WebTransport(self.path.clone())
    }
}

/// The session's own WebSocket, as its heal would redial it.
pub struct HomeLink;

impl ResumableLink for HomeLink {
    fn describe(&self) -> String {
        "the session's WebSocket".into()
    }

    fn path(&self) -> MigratePath {
        MigratePath::Home
    }
}

/// A route's pinned certificate hashes (SHA-256, base64), as the dialler takes them.
pub fn pinned_hashes(hashes: &[String]) -> Result<Vec<[u8; 32]>, String> {
    use base64::Engine;
    hashes
        .iter()
        .map(|hash| {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(hash)
                .map_err(|e| format!("a pinned hash is not base64: {e}"))?;
            bytes
                .try_into()
                .map_err(|_| "a pinned hash is not SHA-256".to_string())
        })
        .collect()
}

/// The kernel's sessions, moved and probed through its node.
pub struct KernelCarrier<T, R: Ratchet> {
    pub this: CitadelWorkspaceService<T, R>,
}

impl<T: IOInterface + Sync, R: Ratchet> SessionMigrator for KernelCarrier<T, R> {
    fn migrate(
        &self,
        cid: u64,
        link: Box<dyn ResumableLink>,
    ) -> BoxFuture<'static, Result<(), MigrateFailure>> {
        let remote = self.this.remote().clone();
        let to = link.path();
        async move {
            let request = NodeRequest::MigrateSession(MigrateSession {
                session_cid: cid,
                to,
            });
            let mut answers = remote
                .send_callback_subscription(request)
                .await
                .map_err(|e| MigrateFailure::Failed(format!("the migrate was not sent: {e}")))?;
            while let Some(answer) = answers.next().await {
                if let NodeResult::Migrate(MigrateResult { outcome, .. }) = answer {
                    return outcome;
                }
            }
            Err(MigrateFailure::Failed(
                "the protocol stopped before it answered the migrate".into(),
            ))
        }
        .boxed()
    }

    fn round_trip(&self, cid: u64, timeout: Duration) -> BoxFuture<'static, Option<Duration>> {
        let remote = self.this.remote().clone();
        async move {
            match remote.probe_server(cid, timeout).await {
                ServerProbeOutcome::Ok(rtt) => Some(rtt),
                _ => None,
            }
        }
        .boxed()
    }
}
