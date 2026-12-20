//! The certificate one end of a P2P QUIC connection presents, and the TLS configs that hold the
//! other end to the certificate it presents (split from `quic.rs`).
//!
//! P2P peers have no CA, so neither end can tell from TLS alone whose certificate it was shown.
//! Each end presents a fresh self-signed [`QuicIdentity`] (the listener as its server
//! certificate, the dialer as its client certificate) and TLS checks only that the peer holds the
//! key of the certificate it presented. Which certificate that must be is confirmed afterwards,
//! over the peers' authenticated session: each names the SHA-256 digests it sees
//! ([`Fingerprints`](crate::udp_traversal::webrtc_types::Fingerprints)), and a connection whose
//! two ends see different certificates has something between them.
//!
//! The certificates' keys are ECDSA P-256, as before: rustls on the `ring` provider has no
//! post-quantum signature scheme. They authenticate nothing on their own; the binding does, under
//! the session's post-quantum keys.

use std::sync::Arc;

use quinn::crypto::rustls::{QuicClientConfig, QuicServerConfig};
use quinn::{ClientConfig, Connection, ServerConfig};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{verify_tls13_signature, CryptoProvider};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use rustls::server::danger::{ClientCertVerified, ClientCertVerifier};
use rustls::{DigitallySignedStruct, DistinguishedName, Error, SignatureScheme};

use super::{generate_self_signed_cert, QUIC_MAX_QUEUED_INCOMING};

/// One end's certificate and key for one P2P QUIC connection.
pub struct QuicIdentity {
    cert: CertificateDer<'static>,
    key: PrivateKeyDer<'static>,
    digest: [u8; 32],
}

impl QuicIdentity {
    /// A fresh self-signed identity.
    pub fn generate() -> Result<Self, anyhow::Error> {
        let (cert_der, key_der) = generate_self_signed_cert()?;
        let key = PrivateKeyDer::try_from(key_der).map_err(anyhow::Error::msg)?;
        Ok(Self {
            digest: certificate_digest(&cert_der),
            cert: CertificateDer::from(cert_der),
            key,
        })
    }

    /// The SHA-256 digest of this identity's certificate.
    pub fn digest(&self) -> [u8; 32] {
        self.digest
    }

    /// A dialer's config: presents this identity and accepts a listener that proves it holds the
    /// key of the certificate it presents.
    pub fn client_config(&self) -> Result<ClientConfig, anyhow::Error> {
        let provider = provider();
        let tls = rustls::ClientConfig::builder_with_provider(provider.clone())
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(ProvesPossession(provider)))
            .with_client_auth_cert(vec![self.cert.clone()], self.key.clone_key())?;
        Ok(ClientConfig::new(Arc::new(QuicClientConfig::try_from(
            tls,
        )?)))
    }

    /// A listener's config: presents this identity and asks the dialer for its own. A dialer
    /// that presents none is accepted (a node from before the binding presents none); the
    /// binding then refuses it if its version says it must have.
    pub fn server_config(&self) -> Result<ServerConfig, anyhow::Error> {
        let provider = provider();
        let tls = rustls::ServerConfig::builder_with_provider(provider.clone())
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .with_client_cert_verifier(Arc::new(ProvesPossession(provider)))
            .with_single_cert(vec![self.cert.clone()], self.key.clone_key())?;
        let mut cfg = ServerConfig::with_crypto(Arc::new(QuicServerConfig::try_from(tls)?));
        cfg.migration(true);
        cfg.max_incoming(QUIC_MAX_QUEUED_INCOMING);
        Ok(cfg)
    }
}

/// The SHA-256 digest of a DER certificate.
pub fn certificate_digest(der: &[u8]) -> [u8; 32] {
    openssl::sha::sha256(der)
}

/// The digest of the certificate the other end of `conn` presented; `None` if it presented none.
pub fn peer_certificate_digest(conn: &Connection) -> Option<[u8; 32]> {
    let chain = conn
        .peer_identity()?
        .downcast::<Vec<CertificateDer<'static>>>()
        .ok()?;
    chain.first().map(|cert| certificate_digest(cert))
}

/// The TLS provider the process installed at start, else ring. The agent installs its one
/// post-quantum provider before any TLS use (citadel-workspace-internal-service/src/agent_tls.rs),
/// so the identities it pins negotiate X25519MLKEM768 with any end that offers it; a process that
/// installs none (the server kernel) keeps ring, as this always used.
fn provider() -> Arc<CryptoProvider> {
    CryptoProvider::get_default()
        .cloned()
        .unwrap_or_else(|| Arc::new(rustls::crypto::ring::default_provider()))
}

/// Accepts any certificate whose holder signs the handshake with its key. Who the certificate
/// belongs to is the binding's question, not this verifier's.
#[derive(Debug)]
struct ProvesPossession(Arc<CryptoProvider>);

impl ProvesPossession {
    fn signed(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        verify_tls13_signature(
            message,
            cert,
            dss,
            &self.0.signature_verification_algorithms,
        )
    }

    fn schemes(&self) -> Vec<SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

/// QUIC is TLS 1.3 only: a TLS 1.2 signature is never asked for, and refused if it is.
fn no_tls12() -> Result<HandshakeSignatureValid, Error> {
    Err(Error::PeerIncompatible(
        rustls::PeerIncompatible::Tls12NotOffered,
    ))
}

impl ServerCertVerifier for ProvesPossession {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        no_tls12()
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.signed(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.schemes()
    }
}

impl ClientCertVerifier for ProvesPossession {
    fn client_auth_mandatory(&self) -> bool {
        false
    }

    fn root_hint_subjects(&self) -> &[DistinguishedName] {
        &[]
    }

    fn verify_client_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _now: UnixTime,
    ) -> Result<ClientCertVerified, Error> {
        Ok(ClientCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        no_tls12()
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.signed(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.schemes()
    }
}

#[cfg(test)]
#[path = "quic_identity_tests.rs"]
mod tests;
