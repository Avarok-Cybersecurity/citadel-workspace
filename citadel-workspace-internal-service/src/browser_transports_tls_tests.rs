//! Startup as `main` runs it: the agent's provider installed first (agent_tls.rs), then the
//! browser transports bound by the same `bind` run.rs calls. Both listeners then complete a
//! handshake with a client that offers X25519MLKEM768 alone, so both serve the agent's one
//! provider; before it, the legacy bridge asked rustls for a default it could not choose and
//! panicked, and WebTransport used ring, which has no ML-KEM.
//!
//! Control: drop `kx_group::X25519MLKEM768` from agent_tls.rs's `provider` → both handshakes fail.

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
        &SystemListeners,
        bind_at,
        false,
        origins,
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
