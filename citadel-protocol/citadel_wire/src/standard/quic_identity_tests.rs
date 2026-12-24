//! What each end of a P2P QUIC connection learns of the other's certificate, and that a
//! certificate counts only for an end that holds its key.

use super::*;
use crate::quic::{insecure, QuicServer, SELF_SIGNED_DOMAIN};
use citadel_io::tokio;
use quinn::Endpoint;
use rustls::server::{ClientHello, ResolvesServerCert};
use rustls::sign::CertifiedKey;
use std::net::SocketAddr;
use std::time::Duration;

const BOUND: Duration = Duration::from_secs(5);

fn loopback() -> SocketAddr {
    "127.0.0.1:0".parse().unwrap()
}

fn server(cfg: ServerConfig) -> Endpoint {
    Endpoint::server(cfg, loopback()).unwrap()
}

/// Dials `listener` with `cfg`; the two ends' connections, or the dial's error.
async fn dial(listener: &Endpoint, cfg: ClientConfig) -> Result<(Connection, Connection), String> {
    let client = Endpoint::client(loopback()).unwrap();
    let addr = listener.local_addr().unwrap();
    let connecting = client
        .connect_with(cfg, addr, SELF_SIGNED_DOMAIN)
        .map_err(|e| e.to_string())?;
    let accept = async {
        let incoming = listener.accept().await.ok_or("listener closed")?;
        incoming.await.map_err(|e| e.to_string())
    };
    let (dialled, accepted) = tokio::time::timeout(BOUND, async {
        tokio::join!(
            async { connecting.await.map_err(|e| e.to_string()) },
            accept
        )
    })
    .await
    .map_err(|_| "the handshake did not finish".to_string())?;
    Ok((dialled?, accepted?))
}

#[tokio::test]
async fn each_end_sees_the_certificate_the_other_presented() {
    let (listening, dialling) = (
        QuicIdentity::generate().unwrap(),
        QuicIdentity::generate().unwrap(),
    );
    assert_ne!(listening.digest(), dialling.digest());
    let listener = server(listening.server_config().unwrap());
    let (dialled, accepted) = dial(&listener, dialling.client_config().unwrap())
        .await
        .unwrap();
    assert_eq!(peer_certificate_digest(&dialled), Some(listening.digest()));
    assert_eq!(peer_certificate_digest(&accepted), Some(dialling.digest()));
}

/// A dialer from before the binding presents no certificate; the listener still accepts it, and
/// sees that it presented none.
#[tokio::test]
async fn a_dialer_from_before_the_binding_is_accepted_without_a_certificate() {
    let listening = QuicIdentity::generate().unwrap();
    let listener = server(listening.server_config().unwrap());
    let (dialled, accepted) = dial(&listener, insecure::configure_client()).await.unwrap();
    assert_eq!(peer_certificate_digest(&dialled), Some(listening.digest()));
    assert_eq!(peer_certificate_digest(&accepted), None);
}

/// A listener from before the binding asks for no certificate; a current dialer still connects.
#[tokio::test]
async fn a_listener_from_before_the_binding_accepts_a_current_dialer() {
    let socket = citadel_io::tokio::net::UdpSocket::bind(loopback())
        .await
        .unwrap();
    let old = QuicServer::new_self_signed(socket).unwrap();
    let dialling = QuicIdentity::generate().unwrap();
    let (dialled, accepted) = dial(&old.endpoint, dialling.client_config().unwrap())
        .await
        .unwrap();
    assert!(peer_certificate_digest(&dialled).is_some());
    assert_eq!(peer_certificate_digest(&accepted), None);
}

/// Presents `cert` but signs with `key`: a certificate copied from another end.
#[derive(Debug)]
struct Impostor(Arc<CertifiedKey>);

impl ResolvesServerCert for Impostor {
    fn resolve(&self, _hello: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        Some(self.0.clone())
    }
}

fn impostor_listener(shown: &QuicIdentity, signing: &QuicIdentity) -> Endpoint {
    let provider = provider();
    let key = provider
        .key_provider
        .load_private_key(signing.key.clone_key())
        .unwrap();
    let certified = CertifiedKey::new(vec![shown.cert.clone()], key);
    let tls = rustls::ServerConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .unwrap()
        .with_no_client_auth()
        .with_cert_resolver(Arc::new(Impostor(Arc::new(certified))));
    server(ServerConfig::with_crypto(Arc::new(
        QuicServerConfig::try_from(tls).unwrap(),
    )))
}

/// The binding names a certificate by its digest, which anything that saw it can copy; only its
/// key cannot be. An end showing another's certificate without the key is refused at the
/// handshake. The control: the verifier the C2S path still uses, which checks no signature, lets
/// the same impostor through.
#[tokio::test]
async fn a_certificate_shown_without_its_key_is_refused() {
    let (victim, mallory, dialling) = (
        QuicIdentity::generate().unwrap(),
        QuicIdentity::generate().unwrap(),
        QuicIdentity::generate().unwrap(),
    );
    let refused = dial(
        &impostor_listener(&victim, &mallory),
        dialling.client_config().unwrap(),
    )
    .await;
    assert!(refused.is_err(), "an impostor's handshake was accepted");

    let (unchecked, _) = dial(
        &impostor_listener(&victim, &mallory),
        insecure::configure_client(),
    )
    .await
    .expect("control: the unchecked verifier accepts the impostor");
    assert_eq!(peer_certificate_digest(&unchecked), Some(victim.digest()));
}

/// Both ends of a P2P connection present ML-DSA-65 certificates. Control: key the identities with
/// ECDSA (`SelfSignedKey::EcdsaP256` in `generate_self_signed_cert`) and this fails.
#[tokio::test]
async fn each_end_presents_an_ml_dsa_certificate() {
    let (listening, dialling) = (
        QuicIdentity::generate().unwrap(),
        QuicIdentity::generate().unwrap(),
    );
    let listener = server(listening.server_config().unwrap());
    let (dialled, accepted) = dial(&listener, dialling.client_config().unwrap())
        .await
        .unwrap();
    // id-ml-dsa-65, 2.16.840.1.101.3.4.3.18, DER-encoded.
    let ml_dsa_65 = [0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12];
    for conn in [&dialled, &accepted] {
        let chain = conn
            .peer_identity()
            .unwrap()
            .downcast::<Vec<CertificateDer<'static>>>()
            .unwrap();
        assert!(chain[0].windows(ml_dsa_65.len()).any(|w| w == ml_dsa_65));
    }
}

/// A dialer offering only classical groups is refused by a P2P listener.
#[tokio::test]
async fn a_classical_dialer_is_refused() {
    let listening = QuicIdentity::generate().unwrap();
    let listener = server(listening.server_config().unwrap());
    let classical = Arc::new(CryptoProvider {
        kx_groups: vec![
            rustls::crypto::aws_lc_rs::kx_group::X25519,
            rustls::crypto::aws_lc_rs::kx_group::SECP256R1,
        ],
        ..rustls::crypto::aws_lc_rs::default_provider()
    });
    let tls = rustls::ClientConfig::builder_with_provider(classical.clone())
        .with_protocol_versions(&[&rustls::version::TLS13])
        .unwrap()
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(ProvesPossession(classical)))
        .with_no_client_auth();
    let cfg = ClientConfig::new(Arc::new(QuicClientConfig::try_from(tls).unwrap()));
    assert!(dial(&listener, cfg).await.is_err());
}
