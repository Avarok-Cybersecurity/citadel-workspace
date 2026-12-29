//! The accept loop: admit, route, dial the workspace, then answer the browser and relay. A
//! measurement session (`/probe`) is answered here instead, without any workspace, and a datagram
//! pair side (`/p/`) is checked here and relayed to its partner only (`pair_pump`).
//!
//! The order is the point. Over-cap sessions are refused before their TLS handshake (no work is
//! spent on them). The workspace is dialled BEFORE the CONNECT is answered, so a browser's
//! WebTransport is "ready" only when the workspace really took the socket: an edge that cannot
//! reach the workspace loses the client's race to the WebSocket instead of winning it with a
//! dead route.

use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use wtransport::endpoint::{endpoint_side::Server, IncomingSession};
use wtransport::Endpoint;

use crate::limits::{Admission, ByteBucket, Ticket};
use crate::metrics::{Ended, Metrics};
use crate::pair_metrics::PairMetrics;
use crate::pair_pump::{pair_side, PairCounters, PairTable, PAIR_DATAGRAM_MAX};
use crate::pair_token::{verify, Claim};
use crate::pair_usage::PairUsage;
use crate::pairs::PairLimits;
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
    pub pairs: PairTable,
    /// Pair sides at once, inside `admission`'s total (settings: below it).
    pub pair_pool: Admission,
    /// The pairing tokens' keys: this relay's current secret's (and, during a rotation, the
    /// previous one's).
    pub pair_keys: Vec<aws_lc_rs::hmac::Key>,
    /// What pairing tokens are bound to.
    pub edge_id: String,
    pub next_side: AtomicU64,
    pub pair_metrics: PairMetrics,
    /// Bytes relayed between pair sides, by workspace tag: the relay allowance's meter.
    pub pair_usage: PairUsage,
}

/// What a routed session goes on to.
enum Plan {
    Relay(Box<crate::upstream::Upstream>),
    Probe,
    Pair(Claim, Ticket),
}

/// The side a token claims, if genuine now, and a pair pool slot for it.
fn admit_pair(token: &str, client: IpAddr, shared: &Shared) -> Result<Plan, Refusal> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let claim = verify(token, &shared.edge_id, &shared.pair_keys, now)
        .map_err(|_| Refusal::PairUnauthorised)?;
    let ticket = shared
        .pair_pool
        .try_admit(client)
        .map_err(|_| Refusal::PairsFull)?;
    Ok(Plan::Pair(claim, ticket))
}

/// The pair side's byte bucket: the lower of the token's ceiling and the edge's own rate, with
/// room for at least one full datagram.
fn pair_bucket(claim: &Claim, limits: &Limits) -> ByteBucket {
    let rate = limits
        .bytes_per_second
        .min(u64::from(claim.bytes_per_second));
    let burst = limits.burst_bytes.min(rate).max(PAIR_DATAGRAM_MAX as u64);
    ByteBucket::new(rate, burst, std::time::Instant::now())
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
        Ok(Err(err)) => {
            log::debug!("session from {client} failed its handshake: {err}");
            return Ok(Ended::Error);
        }
        Err(_) => return Ok(Ended::Error),
    };
    let route = shared.router.route(request.authority(), request.path());
    let plan = match route {
        Ok(Route::Workspace(url)) => shared
            .dialer
            .dial(&url, client, request.origin())
            .await
            .map(|upstream| Plan::Relay(Box::new(upstream))),
        Ok(Route::Probe) => Ok(Plan::Probe),
        Ok(Route::Pair(token)) => admit_pair(&token, client, shared),
        Err(refusal) => Err(refusal),
    };
    let plan = match plan {
        Ok(plan) => plan,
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
    let ended = match plan {
        Plan::Pair(claim, _pair_ticket) => {
            let limits = PairLimits {
                wait: shared.limits.pair_wait,
                idle: shared.limits.pair_idle,
                lifetime: shared.limits.pair_lifetime,
            };
            let id = shared.next_side.fetch_add(1, Relaxed);
            let bucket = pair_bucket(&claim, &shared.limits);
            let counters = PairCounters {
                metrics: &shared.pair_metrics,
                usage: &shared.pair_usage,
            };
            let side = pair_side(
                &connection,
                id,
                claim,
                &shared.pairs,
                &limits,
                bucket,
                counters,
            );
            // Awaited outside the log macro, which evaluates nothing when debug is off.
            let ended = side.await;
            log::debug!("pair side ended: {ended:?}");
            return Ok(Ended::ClientClosed);
        }
        Plan::Probe => {
            shared.metrics.probed();
            probe(&connection, &shared.limits).await
        }
        Plan::Relay(upstream) => {
            shared.metrics.relayed();
            let stream = tokio::time::timeout(
                shared.limits.upstream_connect_timeout,
                connection.accept_bi(),
            )
            .await;
            match stream {
                Ok(Ok((send, recv))) => {
                    relay(recv, send, *upstream, &shared.limits, &shared.metrics).await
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
