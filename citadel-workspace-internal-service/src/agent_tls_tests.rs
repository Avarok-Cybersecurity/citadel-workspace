//! The agent's one TLS backend (agent_tls.rs): the browser loopback's wss bridge and the control
//! plane are reached over X25519MLKEM768 or not at all, the loopback's WebTransport also over
//! X25519 (a browser's WebTransport session offers nothing else of ours); the process default,
//! which only third-party HTTPS uses, prefers the hybrid.
//!
//! Control: add `NamedGroup::X25519` to citadel_wire's `pq_tls::HYBRID_ONLY` → the refusals
//! complete a classical handshake.

use super::*;
use crate::tls_test_support::{
    certificate, classical_only, handshake, nist_only, post_quantum_capable, server,
};

fn control_plane_against(
    server_provider: Arc<CryptoProvider>,
) -> Result<NamedGroup, rustls::Error> {
    let (cert, key, roots) = certificate();
    handshake(
        post_quantum_client(roots).unwrap(),
        server(server_provider, cert, key),
    )
}

fn client_on(provider: Arc<CryptoProvider>, roots: RootCertStore) -> ClientConfig {
    ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth()
}

fn process_default_against(
    server_provider: Arc<CryptoProvider>,
) -> Result<NamedGroup, rustls::Error> {
    let (cert, key, roots) = certificate();
    handshake(
        client_on(process_default(), roots),
        server(server_provider, cert, key),
    )
}

fn loopback_from(client_provider: Arc<CryptoProvider>) -> Result<NamedGroup, rustls::Error> {
    let (cert, key, roots) = certificate();
    handshake(
        client_on(client_provider, roots),
        server(loopback(), cert, key),
    )
}

#[test]
fn the_control_plane_client_negotiates_x25519mlkem768() {
    assert_eq!(
        control_plane_against(post_quantum_capable()),
        Ok(NamedGroup::X25519MLKEM768)
    );
}

#[test]
fn the_control_plane_client_refuses_a_server_with_classical_groups_only() {
    for (what, server_provider) in [("classical", classical_only()), ("NIST", nist_only())] {
        let refused = control_plane_against(server_provider);
        assert!(refused.is_err(), "{what}: completed with {refused:?}");
    }
}

#[test]
fn the_control_plane_client_offers_no_classical_group() {
    let config = control_plane_tls().unwrap();
    assert_eq!(
        groups(config.crypto_provider()),
        vec![NamedGroup::X25519MLKEM768]
    );
}

#[test]
fn the_loopback_serves_a_browser_over_x25519mlkem768() {
    assert_eq!(
        loopback_from(post_quantum_capable()),
        Ok(NamedGroup::X25519MLKEM768)
    );
}

/// No classical fallback on the loopback (owner, 2026-12-22): a browser without ML-KEM, or a
/// client offering only the NIST curves (Windows' Schannel), is refused.
#[test]
fn the_loopback_refuses_a_client_without_ml_kem() {
    for (what, client_provider) in [("classical", classical_only()), ("NIST", nist_only())] {
        let refused = loopback_from(client_provider);
        assert!(refused.is_err(), "{what}: completed with {refused:?}");
    }
}

/// The loopback's WebTransport takes a browser's WebTransport session, which offers classical
/// groups alone, over X25519; the NIST curves alone are still refused, and a client that leads
/// with the hybrid (as a browser's TCP TLS does) still agrees it. The client's order decides: one
/// that leads with X25519 gets X25519. Control: serve `loopback` there and the session is refused.
#[test]
fn the_loopback_webtransport_takes_a_browser_session_over_x25519_and_nothing_weaker() {
    let from = |client_provider: Arc<CryptoProvider>| {
        let (cert, key, roots) = certificate();
        handshake(
            client_on(client_provider, roots),
            server(loopback_webtransport(), cert, key),
        )
    };
    assert_eq!(from(classical_only()), Ok(NamedGroup::X25519));
    assert!(
        from(nist_only()).is_err(),
        "the NIST curves alone were admitted"
    );
    let hybrid_first = Arc::new(CryptoProvider {
        kx_groups: vec![
            rustls::crypto::aws_lc_rs::kx_group::X25519MLKEM768,
            rustls::crypto::aws_lc_rs::kx_group::X25519,
        ],
        ..rustls::crypto::aws_lc_rs::default_provider()
    });
    assert_eq!(from(hybrid_first), Ok(NamedGroup::X25519MLKEM768));
}

#[test]
fn the_process_default_negotiates_ml_kem_with_any_end_that_offers_it() {
    assert_eq!(
        process_default_against(post_quantum_capable()),
        Ok(NamedGroup::X25519MLKEM768)
    );
}

/// Third-party HTTPS keeps its classical fallback until the plan's Q8 is decided.
#[test]
fn the_process_default_still_reaches_a_host_without_ml_kem() {
    assert_eq!(
        process_default_against(classical_only()),
        Ok(NamedGroup::X25519)
    );
}

#[test]
fn installing_is_idempotent_and_installs_the_process_default() {
    install().unwrap();
    install().unwrap();
    let installed = CryptoProvider::get_default().expect("installed");
    assert_eq!(groups(installed), groups(&process_default()));
}

/// P2P identities (citadel_wire's QuicIdentity) take their groups from `pq_tls::P2P`, never from
/// the process default: a QUIC listener that speaks pure ML-KEM-768 alone, which the process
/// default does not offer, accepts their dial.
///
/// Control: make quic_identity.rs's `provider()` return `CryptoProvider::get_default()` → the dial
/// fails.
#[tokio::test]
async fn p2p_identities_dial_with_pure_ml_kem_whatever_the_process_default() {
    use citadel_wire::quic::QuicIdentity;
    use quinn::crypto::rustls::QuicServerConfig;
    install().unwrap();
    let (cert, key, _) = certificate();
    let tls =
        citadel_wire::pq_tls::server_config(citadel_wire::pq_tls::p2p(), vec![cert], key).unwrap();
    let crypto = Arc::new(QuicServerConfig::try_from(tls).unwrap());
    let listener = quinn::Endpoint::server(
        quinn::ServerConfig::with_crypto(crypto),
        "127.0.0.1:0".parse().unwrap(),
    )
    .unwrap();
    let at = listener.local_addr().unwrap();
    let accepted = tokio::spawn(async move { listener.accept().await.unwrap().await });
    let dialler = quinn::Endpoint::client("127.0.0.1:0".parse().unwrap()).unwrap();
    let identity = QuicIdentity::generate().unwrap();
    let dialled = dialler
        .connect_with(identity.client_config().unwrap(), at, "localhost")
        .unwrap()
        .await;
    assert!(dialled.is_ok(), "{dialled:?}");
    assert!(accepted.await.unwrap().is_ok());
}
