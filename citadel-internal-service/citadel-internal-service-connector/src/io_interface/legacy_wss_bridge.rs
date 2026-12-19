//! LEGACY WSS BRIDGE: temporary. Remove it when the owner ends the bridge.
//!
//! Hosted pages now reach the agent over WebTransport on UDP 127.0.0.1 (webtransport/). UIs,
//! menu-bar apps and agents released before that (0.15.22 and earlier) still use
//! `wss://local.avarok.net:<port>` on TCP, under the certificate whose key ships in every agent
//! binary and which anyone can therefore have revoked. Until they have updated, the agent keeps
//! answering that address: TLS only, Host pinned to the certificate's name
//! (handshake_guard.rs, `Arrival::Bridge`), the same frames as ever. It shares the port with the
//! native path (plain ws for the menu-bar app, refused to any request with an Origin): a
//! connection whose first byte is a TLS handshake record is the bridge's.
//!
//! Removal plan (one commit; the PR notes carry the full list):
//! - this file and its tests; `Arrival::Bridge` and the bridge Host arm in handshake_guard.rs;
//!   the `Tls` arm of `AgentTransport` and the `bridge` field in websockets.rs;
//! - the agent's `legacy_wss_bridge.rs`, `tls/local.avarok.net.{crt,key}.pem`, and
//!   renew-agent-tls.yml; the `tokio-rustls`/`rustls-pemfile` dependencies if nothing else
//!   uses them;
//! - the UI's bridge candidate and the `wss://local.avarok.net:12345` CSP entries.

use citadel_io::tokio::net::TcpStream;
use std::io;
use std::sync::Arc;
use tokio_rustls::rustls::crypto::CryptoProvider;
use tokio_rustls::{rustls, server::TlsStream, TlsAcceptor};

/// The first byte of a TLS record carrying a handshake message (a ClientHello).
pub const TLS_HANDSHAKE_RECORD: u8 = 0x16;

/// The certificate the bridge presents, and the one name it answers for.
#[derive(Clone)]
pub struct LegacyWssBridge {
    acceptor: TlsAcceptor,
    name: String,
}

impl LegacyWssBridge {
    /// `name` is the certificate's DNS name; the bridge admits only that Host. `provider` is the
    /// process's TLS crypto provider (the agent's agent_tls.rs), never rustls's implicit default.
    pub fn new(
        certificate_chain: &[u8],
        private_key: &[u8],
        name: &str,
        provider: Arc<CryptoProvider>,
    ) -> io::Result<Self> {
        Ok(Self {
            acceptor: TlsAcceptor::from(Arc::new(tls_config(
                certificate_chain,
                private_key,
                provider,
            )?)),
            name: name.to_string(),
        })
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    /// Whether the connection opens with a TLS ClientHello; peeks, so nothing is consumed.
    pub async fn opens_with_tls(stream: &TcpStream) -> io::Result<bool> {
        let mut first = [0u8; 1];
        Ok(stream.peek(&mut first).await? == 1 && first[0] == TLS_HANDSHAKE_RECORD)
    }

    pub async fn accept(&self, stream: TcpStream) -> io::Result<TlsStream<TcpStream>> {
        self.acceptor.accept(stream).await
    }
}

/// Build a rustls server config from PEM bytes (chain leaf-first; PKCS#8 or RSA key), naming
/// what was wrong on failure.
fn tls_config(
    certificate_chain: &[u8],
    private_key: &[u8],
    provider: Arc<CryptoProvider>,
) -> io::Result<rustls::ServerConfig> {
    let invalid = |why: String| io::Error::new(io::ErrorKind::InvalidData, why);
    let certs: Vec<_> = rustls_pemfile::certs(&mut &certificate_chain[..])
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| invalid(format!("certificate chain is not valid PEM: {e}")))?;
    if certs.is_empty() {
        return Err(invalid(
            "certificate chain contained no CERTIFICATE blocks".into(),
        ));
    }
    let key = rustls_pemfile::private_key(&mut &private_key[..])
        .map_err(|e| invalid(format!("private key is not valid PEM: {e}")))?
        .ok_or_else(|| invalid("private key contained no PRIVATE KEY block".into()))?;
    rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| {
            invalid(format!(
                "the TLS provider supports no safe protocol version: {e}"
            ))
        })?
        .with_no_client_auth()
        .with_single_cert(certs, key)
        // The commonest cause is a key that does not match the chain; rustls says so.
        .map_err(|e| {
            invalid(format!(
                "certificate and key do not form a usable pair: {e}"
            ))
        })
}

#[cfg(test)]
#[path = "legacy_wss_bridge_tests.rs"]
mod tests;
