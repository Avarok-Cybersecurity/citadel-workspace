//! The agent's one TLS backend (agent_tls.rs): the control plane is reached over X25519MLKEM768
//! or not at all, and the process provider prefers it while still reaching today's ring-only
//! workspace server.
//!
//! Control: make `post_quantum_only` offer `kx_group::X25519` → the first test sees X25519, and
//! the refusals complete a classical handshake.

use super::*;
use crate::tls_test_support::{
    certificate, classical_only, handshake, post_quantum_capable, ring_only, server,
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

fn process_provider_against(
    server_provider: Arc<CryptoProvider>,
) -> Result<NamedGroup, rustls::Error> {
    let (cert, key, roots) = certificate();
    let client = ClientConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
    handshake(client, server(server_provider, cert, key))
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
    for (what, server_provider) in [
        ("ring", ring_only()),
        ("aws-lc classical", classical_only()),
    ] {
        let refused = control_plane_against(server_provider);
        assert!(refused.is_err(), "{what}: completed with {refused:?}");
    }
}

#[test]
fn the_control_plane_client_offers_no_classical_group() {
    let config = control_plane_tls().unwrap();
    let offered: Vec<NamedGroup> = config
        .crypto_provider()
        .kx_groups
        .iter()
        .map(|g| g.name())
        .collect();
    assert_eq!(offered, vec![NamedGroup::X25519MLKEM768]);
}

#[test]
fn the_process_provider_negotiates_ml_kem_with_any_end_that_offers_it() {
    assert_eq!(
        process_provider_against(post_quantum_capable()),
        Ok(NamedGroup::X25519MLKEM768)
    );
}

#[test]
fn the_process_provider_still_reaches_todays_ring_only_workspace_server() {
    assert_eq!(
        process_provider_against(ring_only()),
        Ok(NamedGroup::X25519)
    );
}

/// The browser transports serve with [`provider`]. A client offering only the NIST curves, as
/// Windows' Schannel does, got `NoKxGroupsInCommon` from a provider of X25519MLKEM768 and X25519.
///
/// Control: drop `SECP256R1` and `SECP384R1` from `provider` → this handshake fails.
#[test]
fn the_agent_serves_a_client_that_offers_only_the_nist_curves() {
    let (cert, key, roots) = certificate();
    let nist_only = Arc::new(CryptoProvider {
        kx_groups: vec![
            rustls::crypto::aws_lc_rs::kx_group::SECP256R1,
            rustls::crypto::aws_lc_rs::kx_group::SECP384R1,
        ],
        ..rustls::crypto::aws_lc_rs::default_provider()
    });
    let client = ClientConfig::builder_with_provider(nist_only)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
    assert_eq!(
        handshake(client, server(provider(), cert, key)),
        Ok(NamedGroup::secp256r1)
    );
}

#[test]
fn installing_is_idempotent_and_installs_the_agents_provider() {
    install().unwrap();
    install().unwrap();
    let installed = CryptoProvider::get_default().expect("installed");
    assert_eq!(groups(installed), groups(&provider()));
}

/// Identity pinning (citadel_wire's QuicIdentity) dials with the agent's provider: a QUIC listener
/// that speaks X25519MLKEM768 alone accepts it, which ring, the provider it named before, cannot.
///
/// Control: make quic_identity.rs's `provider()` return ring's again → the dial fails.
#[tokio::test]
async fn identity_pinning_dials_with_the_agents_provider() {
    use citadel_wire::quic::QuicIdentity;
    use quinn::crypto::rustls::QuicServerConfig;
    install().unwrap();
    let (cert, key, _) = certificate();
    let tls = rustls::ServerConfig::builder_with_provider(post_quantum_only())
        .with_protocol_versions(&[&rustls::version::TLS13])
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![cert], key)
        .unwrap();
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
