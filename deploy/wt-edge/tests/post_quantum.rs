//! The edge's listener (docs/plans/aws-lc-rs.md): a page offering the hybrid X25519MLKEM768 reaches
//! it, as does a browser's WebTransport session, which offers X25519, P-256 and P-384 alone; a
//! client offering only the NIST curves does not.
//!
//! Controls: drop `NamedGroup::X25519` from `tls::LISTENER_GROUPS` → the browser's session is
//! refused; add `kx_group::SECP256R1` to `post_quantum`'s list and `LISTENER_GROUPS` → the NIST
//! client connects.

mod common;

use std::sync::Arc;
use std::time::Duration;

use common::{connect_with, edge, loopback_client, settings, workspace, Loopback, HOST};
use rustls::crypto::aws_lc_rs::{default_provider, kx_group};
use rustls::crypto::{CryptoProvider, SupportedKxGroup};
use wtransport::tls::client::NoServerVerification;

fn page(groups: Vec<&'static dyn SupportedKxGroup>) -> wtransport::ClientConfig {
    let provider = Arc::new(CryptoProvider {
        kx_groups: groups,
        ..default_provider()
    });
    let mut tls = rustls::ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .unwrap()
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(NoServerVerification::new()))
        .with_no_client_auth();
    tls.alpn_protocols = vec![wtransport::tls::WEBTRANSPORT_ALPN.to_vec()];
    loopback_client()
        .with_custom_tls(tls)
        .max_idle_timeout(Some(Duration::from_secs(3)))
        .unwrap()
        .dns_resolver(Loopback)
        .build()
}

#[tokio::test]
async fn a_page_and_a_browser_s_webtransport_session_reach_the_edge_and_the_nist_curves_do_not() {
    let ws = workspace().await;
    let (addr, _) = edge(settings(ws.port, &[])).await;

    let browser = page(vec![kx_group::X25519MLKEM768, kx_group::X25519]);
    let reached = connect_with(browser, addr, HOST, "/probe").await;
    assert!(reached.is_ok(), "{:?}", reached.err());

    let session = page(vec![
        kx_group::X25519,
        kx_group::SECP256R1,
        kx_group::SECP384R1,
    ]);
    let reached = connect_with(session, addr, HOST, "/probe").await;
    assert!(reached.is_ok(), "{:?}", reached.err());

    let nist = page(vec![kx_group::SECP256R1, kx_group::SECP384R1]);
    let refused = tokio::time::timeout(
        Duration::from_secs(10),
        connect_with(nist, addr, HOST, "/probe"),
    )
    .await
    .expect("the refusal arrives");
    assert!(refused.is_err(), "the edge admitted the NIST curves alone");
}
