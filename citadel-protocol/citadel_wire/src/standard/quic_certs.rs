//! Verifying and non-verifying QUIC TLS configs (split from `quic.rs`).

use super::*;

pub mod secure {
    use std::sync::Arc;

    use quinn::crypto::rustls::QuicServerConfig;

    use crate::pq_tls;

    /// A client of ours that trusts `roots`, offering `pq_tls::OUTBOUND`.
    pub fn client_config(
        roots: rustls::RootCertStore,
    ) -> Result<rustls::ClientConfig, rustls::Error> {
        let mut cfg = rustls::ClientConfig::builder_with_provider(pq_tls::outbound())
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .with_root_certificates(roots)
            .with_no_client_auth();
        cfg.enable_early_data = true;
        cfg.enable_sni = true;
        Ok(cfg)
    }

    /// The server's QUIC listener: only our clients reach it, so it admits `pq_tls::OURS_LISTENER`.
    ///
    /// QUIC requires TLS 1.3 and a maximum early data size of 0 or `u32::MAX`.
    pub fn server_config(
        cert_chain: Vec<crate::exports::Certificate<'static>>,
        key: crate::exports::PrivateKey<'static>,
    ) -> Result<quinn::ServerConfig, anyhow::Error> {
        let mut tls = pq_tls::server_config(pq_tls::ours_listener(), cert_chain, key)?;
        tls.max_early_data_size = u32::MAX;
        let mut cfg = quinn::ServerConfig::with_crypto(Arc::new(QuicServerConfig::try_from(tls)?));

        cfg.migration(true);
        cfg.max_incoming(super::QUIC_MAX_QUEUED_INCOMING);

        Ok(cfg)
    }
}

pub mod insecure {
    use std::sync::Arc;

    use quinn::crypto::rustls::QuicClientConfig;
    use quinn::ClientConfig;
    use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
    use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
    use rustls::{DigitallySignedStruct, Error, SignatureScheme};

    use crate::pq_tls;

    /// Checks no certificate; advertises the schemes its provider verifies, ML-DSA among them.
    #[derive(Debug)]
    struct NoServerCertVerification(Arc<rustls::crypto::CryptoProvider>);

    impl ServerCertVerifier for NoServerCertVerification {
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
            Ok(HandshakeSignatureValid::assertion())
        }

        fn verify_tls13_signature(
            &self,
            _message: &[u8],
            _cert: &CertificateDer<'_>,
            _dss: &DigitallySignedStruct,
        ) -> Result<HandshakeSignatureValid, Error> {
            Ok(HandshakeSignatureValid::assertion())
        }

        fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
            pq_tls::verify_schemes(&self.0)
        }
    }

    /// A client of ours that checks no certificate, offering `pq_tls::OUTBOUND`.
    pub fn rustls_client_config() -> rustls::ClientConfig {
        let provider = pq_tls::outbound();
        let mut rustls_config = rustls::ClientConfig::builder_with_provider(provider.clone())
            .with_protocol_versions(&[&rustls::version::TLS13])
            .expect("aws-lc-rs supports TLS 1.3")
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(NoServerCertVerification(provider)))
            .with_no_client_auth();

        // Add requirements for TryFrom to succeed
        rustls_config.enable_sni = true;
        rustls_config.enable_early_data = true;

        rustls_config
    }

    pub fn get_quic_client_config() -> QuicClientConfig {
        QuicClientConfig::try_from(rustls_client_config())
            .expect("Failed to create QuicClientConfig")
    }

    pub fn configure_client() -> ClientConfig {
        ClientConfig::new(Arc::new(get_quic_client_config()))
    }
}
