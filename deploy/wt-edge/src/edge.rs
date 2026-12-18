//! The accept loop: admit, route, dial the workspace, then answer the browser and relay. A
//! measurement session (`/probe`) is answered here instead, without any workspace.
//!
//! The order is the point. Over-cap sessions are refused before their TLS handshake (no work is
//! spent on them). The workspace is dialled BEFORE the CONNECT is answered, so a browser's
//! WebTransport is "ready" only when the workspace really took the socket: an edge that cannot
//! reach the workspace loses the client's race to the WebSocket instead of winning it with a
//! dead route.

use std::net::SocketAddr;
use std::sync::Arc;
use wtransport::endpoint::{endpoint_side::Server, IncomingSession};
use wtransport::Endpoint;

use crate::limits::{Admission, Ticket};
use crate::metrics::{Ended, Metrics};
use crate::probe::probe;
use crate::pump::relay;
use crate::refusal::{Answer, Refusal};
use crate::route::{Route, Router};
use crate::settings::Limits;
use crate::tls::{Reloader, ServerSetup};
use crate::upstream::Dialer;

/// What every session shares.
pub struct Shared {
    pub router: Router,
    pub dialer: Dialer,
    pub limits: Limits,
    pub admission: Admission,
    pub metrics: Metrics,
}

pub struct Edge {
    endpoint: Arc<Endpoint<Server>>,
    shared: Arc<Shared>,
    setup: ServerSetup,
}

impl Edge {
    pub fn new(endpoint: Endpoint<Server>, shared: Arc<Shared>, setup: ServerSetup) -> Self {
        Self {
            endpoint: Arc::new(endpoint),
            shared,
            setup,
        }
    }

    /// What SIGHUP calls: re-reads the certificate into this endpoint.
    pub fn reloader(&self) -> Reloader {
        Reloader {
            endpoint: self.endpoint.clone(),
            setup: self.setup.clone(),
        }
    }

    pub fn local_addr(&self) -> std::io::Result<SocketAddr> {
        self.endpoint.local_addr()
    }

    /// Relays sessions until the task running this is dropped.
    pub async fn run(self) {
        loop {
            let incoming = self.endpoint.accept().await;
            let shared = self.shared.clone();
            match shared.admission.try_admit(incoming.remote_address().ip()) {
                Err(refusal) => {
                    shared.metrics.refused(refusal);
                    incoming.refuse();
                }
                Ok(ticket) => {
                    tokio::spawn(async move {
                        let ended = session(incoming, ticket, &shared).await;
                        log::debug!("session ended: {ended:?}");
                    });
                }
            }
        }
    }
}

async fn session(
    incoming: IncomingSession,
    _ticket: Ticket,
    shared: &Shared,
) -> Result<Ended, Refusal> {
    let client = incoming.remote_address().ip();
    // A client that completes QUIC but never sends its CONNECT holds a slot only this long.
    let request = match tokio::time::timeout(shared.limits.upstream_connect_timeout, incoming).await
    {
        Ok(Ok(request)) => request,
        _ => return Ok(Ended::Error),
    };
    let route = shared.router.route(request.authority(), request.path());
    let upstream = match route {
        Ok(Route::Workspace(url)) => shared
            .dialer
            .dial(&url, client, request.origin())
            .await
            .map(Some),
        Ok(Route::Probe) => Ok(None),
        Err(refusal) => Err(refusal),
    };
    let upstream = match upstream {
        Ok(upstream) => upstream,
        Err(refusal) => {
            shared.metrics.refused(refusal);
            match refusal.answer() {
                Answer::Forbidden => request.forbidden().await,
                Answer::NotFound => request.not_found().await,
                Answer::TooManyRequests => request.too_many_requests().await,
            }
            return Err(refusal);
        }
    };
    let Ok(connection) = request.accept().await else {
        shared.metrics.ended(Ended::Error);
        return Ok(Ended::Error);
    };
    let ended = match upstream {
        None => {
            shared.metrics.probed();
            probe(&connection, &shared.limits).await
        }
        Some(upstream) => {
            shared.metrics.relayed();
            let stream = tokio::time::timeout(
                shared.limits.upstream_connect_timeout,
                connection.accept_bi(),
            )
            .await;
            match stream {
                Ok(Ok((send, recv))) => {
                    relay(recv, send, upstream, &shared.limits, &shared.metrics).await
                }
                _ => Ended::Error,
            }
        }
    };
    shared.metrics.rtt(connection.rtt());
    shared.metrics.ended(ended);
    connection.close(0u32.into(), b"");
    Ok(ended)
}
