//! The hosted UI's transport to the desktop agent: WebTransport (HTTP/3 over QUIC) on UDP
//! `127.0.0.1:<port>`, under a self-signed certificate the agent mints on this device (certs/)
//! and the page pins by hash with `serverCertificateHashes`. No certificate authority, no shared
//! key, nothing for anyone else to revoke. Works in Safari, Chrome and Firefox from an https page
//! (measured in the spike, ~/avarok/spike-local-transport/RESULTS.md).
//!
//! Loopback by construction: the listener takes a port, never an address, and binds 127.0.0.1.
//! The agent holds decrypted P2P plaintext behind this socket; it never reaches the LAN.
//!
//! Wire contract: admission.rs (who), frame_codec.rs (framing), session.rs (streams).

pub mod admission;
pub mod certs;
mod endpoint;
pub mod frame_codec;
pub mod session;
pub mod tls;

use crate::io_interface::local_owner::{Connection, OwnerCheck, Protocol};
use crate::io_interface::origin_policy::OriginPolicy;
use crate::io_interface::IOInterface;
use admission::{admit, ConnectRequest};
use async_trait::async_trait;
use certs::ServedCerts;
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use citadel_io::tokio::sync::watch;
use citadel_io::tokio::time::timeout;
use endpoint::LoopbackEndpoint;
use session::{announce, spawn_pumps, WebTransportSink, WebTransportStream};
use std::io;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use wtransport::endpoint::IncomingSessionFuture;
use wtransport::tls::rustls::crypto::CryptoProvider;
use wtransport::{quinn, ServerConfig};

/// How long each phase of opening a session may take (request, accept, control stream). A browser takes
/// milliseconds; the bound keeps half-finished sessions from accumulating.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
/// Keep-alives hold the session open through an idle page; the idle bound ends a vanished one.
const KEEP_ALIVE: Duration = Duration::from_secs(5);
const MAX_IDLE: Duration = Duration::from_secs(30);

pub struct WebTransportInterface {
    endpoint: Option<Arc<LoopbackEndpoint>>,
    port: u16,
    origins: OriginPolicy,
    owners: OwnerCheck,
    certs: watch::Receiver<ServedCerts>,
    provider: Arc<CryptoProvider>,
    incoming: Option<UnboundedReceiver<(WebTransportSink, WebTransportStream)>>,
}

fn server_config(
    port: u16,
    certs: &ServedCerts,
    provider: &Arc<CryptoProvider>,
) -> io::Result<ServerConfig> {
    tls::server_config(port, certs, provider.clone(), KEEP_ALIVE, MAX_IDLE)
}

impl WebTransportInterface {
    /// Bind UDP `127.0.0.1:port`, serving whatever `certs` holds now and switching when it
    /// changes. `origins` is required, as on the WebSocket. `provider` is the process's TLS
    /// crypto provider (tls.rs).
    pub fn bind(
        port: u16,
        origins: OriginPolicy,
        owners: OwnerCheck,
        certs: watch::Receiver<ServedCerts>,
        provider: Arc<CryptoProvider>,
    ) -> io::Result<Self> {
        let endpoint =
            LoopbackEndpoint::bind(port, &server_config(port, &certs.borrow(), &provider)?)?;
        let port = endpoint.local_addr()?.port();
        Ok(Self {
            endpoint: Some(Arc::new(endpoint)),
            port,
            origins,
            owners,
            certs,
            provider,
            incoming: None,
        })
    }

    pub fn port(&self) -> u16 {
        self.port
    }
}

/// Serve each new certificate to new sessions; live sessions keep the one they began with.
async fn follow_certificates(
    endpoint: Arc<LoopbackEndpoint>,
    port: u16,
    mut certs: watch::Receiver<ServedCerts>,
    provider: Arc<CryptoProvider>,
) {
    let mut served = certs.borrow_and_update().served.hash();
    while certs.changed().await.is_ok() {
        let now = certs.borrow_and_update().clone();
        if now.served.hash() == served {
            continue;
        }
        match server_config(port, &now, &provider) {
            Ok(config) => {
                endpoint.reload(&config);
                served = now.served.hash();
            }
            Err(e) => {
                log::error!(target: "citadel", "could not switch the loopback certificate: {e}")
            }
        }
    }
}

type Admitted = (WebTransportSink, WebTransportStream);

fn other(e: impl std::fmt::Display) -> io::Error {
    io::Error::other(e.to_string())
}

fn timed_out(what: &str) -> io::Error {
    io::Error::new(
        io::ErrorKind::TimedOut,
        format!("{what} did not arrive within {HANDSHAKE_TIMEOUT:?}"),
    )
}

fn from(client: SocketAddr, port: u16) -> Connection {
    Connection::new(Protocol::Udp, client, tls::loopback(port))
}

/// Whose port the client is on, admission, then the control stream, each bounded by `HANDSHAKE_TIMEOUT`. A session that never
/// opens its control stream is closed, so neither it nor its announcements outlive the bound.
///
/// The port is checked twice, before anything is read and once the control stream is open: UDP
/// has no connection to look up, so this shows the port was this user's at both ends of the
/// handshake, and the session cannot leave it (tls.rs).
async fn handshake(
    incoming: quinn::Incoming,
    port: u16,
    origins: &OriginPolicy,
    owners: &OwnerCheck,
    certs: watch::Receiver<ServedCerts>,
) -> io::Result<Option<Admitted>> {
    // A refusal is written down by the check itself.
    if owners
        .admit(from(incoming.remote_address(), port))
        .await
        .is_err()
    {
        incoming.refuse();
        return Ok(None);
    }
    let incoming = IncomingSessionFuture::with_quic_incoming(incoming);
    let request = timeout(HANDSHAKE_TIMEOUT, incoming)
        .await
        .map_err(|_| timed_out("the session request"))?
        .map_err(other)?;
    let connect = ConnectRequest {
        authority: request.authority(),
        path: request.path(),
        origin: request.origin(),
    };
    let origin = match admit(connect, port, origins) {
        Ok(origin) => origin,
        Err(refusal) => {
            log::warn!(target: "citadel", "WebTransport session REFUSED: {}; authority {:?}, path {:?}, origin {:?}",
                refusal.reason(), connect.authority, connect.path, connect.origin.unwrap_or("<none>"));
            if refusal.is_not_found() {
                request.not_found().await
            } else {
                request.forbidden().await
            }
            return Ok(None);
        }
    };
    let connection = timeout(HANDSHAKE_TIMEOUT, request.accept())
        .await
        .map_err(|_| timed_out("the session"))?
        .map_err(other)?;
    // Announced at once, not after the control stream: a QUIC stream the page has opened but not
    // yet written to is invisible here, and a page probing for the agent may never write.
    let announcer = connection.clone();
    drop(citadel_io::tokio::task::spawn(async move {
        let Ok(opening) = announcer.open_uni().await else {
            return;
        };
        let Ok(notices) = opening.await else { return };
        // Holds the connection for as long as the page may need telling.
        citadel_io::tokio::select! {
            _ = announce(notices, certs) => {}
            _ = announcer.closed() => {}
        }
    }));
    let (send, recv) = match timeout(HANDSHAKE_TIMEOUT, connection.accept_bi()).await {
        Ok(stream) => stream.map_err(other)?,
        Err(_) => {
            connection.close(0u32.into(), b"no control stream");
            return Err(timed_out("the control stream"));
        }
    };
    if owners
        .admit(from(connection.remote_address(), port))
        .await
        .is_err()
    {
        connection.close(0u32.into(), b"");
        return Ok(None);
    }
    Ok(Some(spawn_pumps(recv, send, origin)))
}

async fn accept_loop(
    endpoint: Arc<LoopbackEndpoint>,
    port: u16,
    origins: OriginPolicy,
    owners: OwnerCheck,
    certs: watch::Receiver<ServedCerts>,
    tx: UnboundedSender<Admitted>,
) {
    while let Some(incoming) = endpoint.accept().await {
        let (origins, owners) = (origins.clone(), owners.clone());
        let (certs, tx) = (certs.clone(), tx.clone());
        drop(citadel_io::tokio::task::spawn(async move {
            match handshake(incoming, port, &origins, &owners, certs).await {
                Ok(Some(admitted)) => {
                    let _ = tx.send(admitted);
                }
                Ok(None) => {}
                Err(e) => {
                    log::debug!(target: "citadel", "WebTransport session failed before it opened: {e}")
                }
            }
        }));
    }
    log::info!(target: "citadel", "the loopback WebTransport endpoint closed; it takes no more sessions");
}

/// Page script cannot read local files; see `IOInterface::CALLER_CAN_ALREADY_READ_LOCAL_FILES`.
const _: () = assert!(!<WebTransportInterface as IOInterface>::CALLER_CAN_ALREADY_READ_LOCAL_FILES);

#[async_trait]
impl IOInterface for WebTransportInterface {
    type Sink = WebTransportSink;
    type Stream = WebTransportStream;
    const CALLER_CAN_ALREADY_READ_LOCAL_FILES: bool = false;

    /// As the check it was given (local_owner).
    fn serves_only_its_user(&self) -> bool {
        self.owners.asks_the_system()
    }

    fn handshake_origin(sink: &Self::Sink) -> Option<&str> {
        Some(sink.origin())
    }

    /// The next session whose control stream is open. Handshakes run concurrently and bounded,
    /// as on the WebSocket, so one stalled peer never holds up the next page.
    async fn next_connection(&mut self) -> Option<(Self::Sink, Self::Stream)> {
        if self.incoming.is_none() {
            let endpoint = self.endpoint.take()?;
            let (tx, rx) = unbounded_channel();
            self.incoming = Some(rx);
            drop(citadel_io::tokio::task::spawn(follow_certificates(
                endpoint.clone(),
                self.port,
                self.certs.clone(),
                self.provider.clone(),
            )));
            drop(citadel_io::tokio::task::spawn(accept_loop(
                endpoint,
                self.port,
                self.origins.clone(),
                self.owners.clone(),
                self.certs.clone(),
                tx,
            )));
        }
        self.incoming.as_mut()?.recv().await
    }
}

#[cfg(test)]
mod owner_tests;
#[cfg(test)]
#[path = "listener_tests.rs"]
mod tests;
