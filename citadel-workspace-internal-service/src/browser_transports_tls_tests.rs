//! Startup as `main` runs it: the process default installed first (agent_tls.rs), then the
//! browser transports bound by the same `bind` run.rs calls. Both listeners serve the loopback's
//! provider: a client offering X25519MLKEM768 alone completes a handshake, one without ML-KEM
//! does not.
//!
//! Control: make agent_tls.rs's `loopback` return `pq_tls::ours_listener()` → the first test's
//! handshakes fail.

use super::*;
use crate::tls_test_support::post_quantum_only_accepting_any;
use citadel_internal_service_connector::io_interface::webtransport::admission::SESSION_PATH;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_test_common as common;
use rustls::pki_types::ServerName;
use rustls::NamedGroup;
use std::sync::Arc;
use wtransport::endpoint::ConnectOptions;

const HOSTED: &str = "https://work.avarok.net";

#[tokio::test]
async fn at_startup_both_browser_transports_serve_the_agents_post_quantum_provider() {
    crate::agent_tls::install().unwrap();
    let port = common::get_free_port();
    let origins = OriginPolicy::parse(HOSTED).unwrap();
    let bind_at = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let transports = bind(
        &tests::BOTH,
        bind_at,
        false,
        origins,
        // The clients run in this process, which the agent never takes for its caller.
        OwnerCheck::any_user(),
        &BackendType::InMemory,
    )
    .await
    .expect("the browser transports start");
    if let Some(driver) = transports.driver {
        drop(tokio::spawn(driver.run()));
    }
    let mut io = transports.io;
    drop(tokio::spawn(async move {
        while io.next_connection().await.is_some() {}
    }));

    // The legacy wss bridge, on the TCP port.
    let connector =
        tokio_rustls::TlsConnector::from(Arc::new(post_quantum_only_accepting_any(None)));
    let tcp = tokio::net::TcpStream::connect(bind_at).await.unwrap();
    let name = ServerName::try_from("local.avarok.net").unwrap();
    let tls = connector
        .connect(name, tcp)
        .await
        .expect("the bridge completes a PQ-only handshake");
    let group = tls
        .get_ref()
        .1
        .negotiated_key_exchange_group()
        .map(|g| g.name());
    assert_eq!(group, Some(NamedGroup::X25519MLKEM768));

    // WebTransport, on the UDP port: QUIC's handshake can only complete on the one group offered.
    let alpn = wtransport::tls::WEBTRANSPORT_ALPN;
    let config = wtransport::ClientConfig::builder()
        .with_bind_default()
        .with_custom_tls(post_quantum_only_accepting_any(Some(alpn)))
        .build();
    let endpoint = wtransport::Endpoint::client(config).unwrap();
    let options = ConnectOptions::builder(format!("https://127.0.0.1:{port}{SESSION_PATH}"))
        .add_header("origin", HOSTED)
        .build();
    endpoint
        .connect(options)
        .await
        .expect("WebTransport admits a PQ-only page");
}

/// A browser without ML-KEM is refused by both loopback listeners: there is no classical
/// fallback (the page tells its user to update the browser instead).
///
/// Control: add `NamedGroup::X25519` to citadel_wire's `pq_tls::HYBRID_ONLY` → both complete.
#[tokio::test]
async fn a_browser_without_ml_kem_is_refused_by_both_browser_transports() {
    use crate::tls_test_support::{accepting_any, classical_only, nist_only};
    crate::agent_tls::install().unwrap();
    let port = common::get_free_port();
    let origins = OriginPolicy::parse(HOSTED).unwrap();
    let bind_at = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let transports = bind(
        &tests::BOTH,
        bind_at,
        false,
        origins,
        // The clients run in this process, which the agent never takes for its caller.
        OwnerCheck::any_user(),
        &BackendType::InMemory,
    )
    .await
    .expect("the browser transports start");
    if let Some(driver) = transports.driver {
        drop(tokio::spawn(driver.run()));
    }
    let mut io = transports.io;
    drop(tokio::spawn(async move {
        while io.next_connection().await.is_some() {}
    }));

    for (what, provider) in [("classical", classical_only()), ("NIST", nist_only())] {
        let connector =
            tokio_rustls::TlsConnector::from(Arc::new(accepting_any(provider.clone(), None)));
        let tcp = tokio::net::TcpStream::connect(bind_at).await.unwrap();
        let name = ServerName::try_from("local.avarok.net").unwrap();
        let refused = connector.connect(name, tcp).await;
        assert!(refused.is_err(), "the bridge admitted a {what} client");

        let config = wtransport::ClientConfig::builder()
            .with_bind_default()
            .with_custom_tls(accepting_any(
                provider,
                Some(wtransport::tls::WEBTRANSPORT_ALPN),
            ))
            .max_idle_timeout(Some(std::time::Duration::from_secs(3)))
            .unwrap()
            .build();
        let endpoint = wtransport::Endpoint::client(config).unwrap();
        let options = ConnectOptions::builder(format!("https://127.0.0.1:{port}{SESSION_PATH}"))
            .add_header("origin", HOSTED)
            .build();
        let refused = tokio::time::timeout(
            std::time::Duration::from_secs(10),
            endpoint.connect(options),
        )
        .await
        .expect("the refusal arrives");
        assert!(refused.is_err(), "WebTransport admitted a {what} client");
    }
}
