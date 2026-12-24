//! The listener's QUIC endpoint, whose accept ends, rather than panics, once it has closed.
//!
//! wtransport's `Endpoint::accept` panics ("Endpoint cannot be closed") when its QUIC endpoint has
//! closed, and a runtime shutting down closes it while the accept loop can still be polled. So the
//! QUIC endpoint is built here from wtransport's own server configuration, and each connection is
//! handed to wtransport as a session, as the SDK's listeners do
//! (citadel_proto/src/proto/misc/native_wt_endpoint.rs).

use super::tls::loopback;
use std::io;
use std::net::SocketAddr;
use std::sync::Arc;
use wtransport::endpoint::IncomingSessionFuture;
use wtransport::quinn;
use wtransport::ServerConfig;

pub struct LoopbackEndpoint {
    quic: quinn::Endpoint,
}

impl LoopbackEndpoint {
    /// Binds `config`'s QUIC transport and TLS on loopback `port`.
    pub fn bind(port: u16, config: &ServerConfig) -> io::Result<Self> {
        let quic = quinn::Endpoint::new(
            config.quic_endpoint_config().clone(),
            Some(config.quic_config().clone()),
            std::net::UdpSocket::bind(loopback(port))?,
            Arc::new(quinn::TokioRuntime),
        )?;
        Ok(Self { quic })
    }

    /// The next session attempt, or `None` once the endpoint has closed.
    pub async fn accept(&self) -> Option<IncomingSessionFuture> {
        let incoming = self.quic.accept().await?;
        Some(IncomingSessionFuture::with_quic_incoming(incoming))
    }

    /// Serves `config`'s TLS to new sessions; live ones keep theirs.
    pub fn reload(&self, config: &ServerConfig) {
        self.quic
            .set_server_config(Some(config.quic_config().clone()));
    }

    pub fn local_addr(&self) -> io::Result<SocketAddr> {
        self.quic.local_addr()
    }

    #[cfg(test)]
    pub fn close(&self, code: quinn::VarInt, reason: &[u8]) {
        self.quic.close(code, reason);
    }
}
