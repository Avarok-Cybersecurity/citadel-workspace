//! What the TLS tests share (agent_tls_tests.rs, operator_key_tests.rs, the startup test in
//! browser_transports_tests.rs): a certificate made per test, servers on a chosen provider, a
//! handshake run in memory, and a client that checks the signature but not the name, for
//! listeners whose certificate a test does not hold.

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{aws_lc_rs, ring, verify_tls13_signature, CryptoProvider};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, ServerName, UnixTime};
use rustls::{
    ClientConfig, ClientConnection, DigitallySignedStruct, NamedGroup, RootCertStore, ServerConfig,
    ServerConnection, SignatureScheme,
};
use std::sync::Arc;

pub const NAME: &str = "localhost";

/// A self-signed certificate for [`NAME`], its key, and the roots that trust it.
pub fn certificate() -> (
    CertificateDer<'static>,
    PrivateKeyDer<'static>,
    RootCertStore,
) {
    let made = rcgen::generate_simple_self_signed(vec![NAME.to_string()]).unwrap();
    let cert = made.cert.der().clone();
    let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(made.signing_key.serialize_der()));
    let mut roots = RootCertStore::empty();
    roots.add(cert.clone()).unwrap();
    (cert, key, roots)
}

/// A control plane that offers X25519MLKEM768 (aws-lc-rs's defaults, as Cloudflare does).
pub fn post_quantum_capable() -> Arc<CryptoProvider> {
    Arc::new(aws_lc_rs::default_provider())
}

/// A server with no ML-KEM at all: today's workspace server (its rustls has ring alone).
pub fn ring_only() -> Arc<CryptoProvider> {
    Arc::new(ring::default_provider())
}

/// A server on aws-lc-rs that offers classical groups only.
pub fn classical_only() -> Arc<CryptoProvider> {
    Arc::new(CryptoProvider {
        kx_groups: vec![aws_lc_rs::kx_group::X25519, aws_lc_rs::kx_group::SECP256R1],
        ..aws_lc_rs::default_provider()
    })
}

pub fn server(
    provider: Arc<CryptoProvider>,
    cert: CertificateDer<'static>,
    key: PrivateKeyDer<'static>,
) -> ServerConfig {
    ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![cert], key)
        .unwrap()
}

/// A full handshake between `client` and `server` in memory: the group agreed, or why not.
pub fn handshake(client: ClientConfig, server: ServerConfig) -> Result<NamedGroup, rustls::Error> {
    let name = ServerName::try_from(NAME).unwrap();
    let mut c = ClientConnection::new(Arc::new(client), name)?;
    let mut s = ServerConnection::new(Arc::new(server))?;
    while c.is_handshaking() || s.is_handshaking() {
        let mut to_server = Vec::new();
        while c.wants_write() {
            c.write_tls(&mut to_server).unwrap();
        }
        s.read_tls(&mut &to_server[..]).unwrap();
        let served = s.process_new_packets();
        let mut to_client = Vec::new();
        while s.wants_write() {
            s.write_tls(&mut to_client).unwrap();
        }
        c.read_tls(&mut &to_client[..]).unwrap();
        c.process_new_packets()?;
        served?;
        if to_server.is_empty() && to_client.is_empty() {
            return Err(rustls::Error::General("the handshake stalled".into()));
        }
    }
    Ok(c.negotiated_key_exchange_group()
        .expect("a finished handshake agreed a group")
        .name())
}

/// Accepts any certificate whose holder signs the handshake with its key.
#[derive(Debug)]
pub struct SignedByItsKey(pub Arc<CryptoProvider>);

impl ServerCertVerifier for SignedByItsKey {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Err(rustls::Error::General("TLS 1.3 only".into()))
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(
            message,
            cert,
            dss,
            &self.0.signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

/// The agent's post-quantum-only client config (agent_tls.rs's), trusting any key-holder.
pub fn post_quantum_only_accepting_any(alpn: Option<&[u8]>) -> ClientConfig {
    let mut config = crate::agent_tls::post_quantum_client(RootCertStore::empty()).unwrap();
    let provider = config.crypto_provider().clone();
    config
        .dangerous()
        .set_certificate_verifier(Arc::new(SignedByItsKey(provider)));
    if let Some(alpn) = alpn {
        config.alpn_protocols = vec![alpn.to_vec()];
    }
    config
}
