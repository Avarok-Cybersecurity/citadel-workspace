//! Minimal WebSocket server for WASM integration testing.
//!
//! Starts a Citadel server that accepts WebSocket connections on port 25522.
//! Used by `cargo make test-wasm-integration` to provide a native backend
//! for WASM client tests running in headless Chrome.
//!
//! It also answers STUN binding requests on [`BROWSER_STUN_SERVERS`]: a browser's ICE agent
//! contacts its node's STUN servers, and one that never answers holds ICE gathering for the
//! agent's whole STUN timeout (about 40 s a side), past the browser test's deadline.
//!
//! # Usage
//! ```sh
//! cargo run --example wasm_test_server --features localhost-testing
//! ```

use citadel_io::tokio;
use citadel_sdk::prefabs::server::client_connect_listener::ClientConnectListenerKernel;
use citadel_sdk::prelude::*;
use citadel_sdk::test_common::{answer_stun, BROWSER_STUN_SERVERS};
use std::net::SocketAddr;

const WS_PORT: u16 = 25522;
/// The WebTransport listener's UDP port (`wasm_c2s_webtransport`).
const WT_PORT: u16 = 25524;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    citadel_logging::setup_log();

    for endpoint in BROWSER_STUN_SERVERS {
        let socket = tokio::net::UdpSocket::bind(endpoint).await?;
        drop(tokio::spawn(answer_stun(socket)));
    }

    let tcp_addr: SocketAddr = "127.0.0.1:25521".parse()?;
    let ws_addr: SocketAddr = format!("127.0.0.1:{WS_PORT}").parse()?;

    // A fresh self-signed certificate per run. Chrome is told to accept exactly its key, by the
    // SPKI hash printed below (`--ignore-certificate-errors-spki-list`, see Makefile.toml); a page
    // pins the certificate itself by its DER hash (`serverCertificateHashes`), which any browser
    // takes only for a P-256 certificate valid at most 14 days.
    let wt_cert = pinnable_certificate()?;
    let spki_sha256 = sha256::digest(
        rcgen::PublicKeyData::subject_public_key_info(&wt_cert.signing_key).as_slice(),
    );
    let cert_sha256 = sha256::digest(wt_cert.cert.der().as_ref());

    let kernel = ClientConnectListenerKernel::<_, _, StackedRatchet>::new(|conn| async move {
        log::info!("WASM client connected: cid={}", conn.cid);
        Ok(())
    });

    let server = DefaultNodeBuilder::default()
        .with_link_manager(LinkManagerMode::Legacy)
        .with_node_type(NodeType::Server(tcp_addr))
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::PRODUCTION_DIRECT_PATH_POLICY)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_path_policy(citadel_sdk::test_common::localhost_path_policy())
        .with_server_limits(citadel_sdk::test_common::localhost_server_limits())
        .with_server_keep_alive(citadel_sdk::test_common::localhost_keep_alive())
        .with_websocket_listener(ws_addr)
        .with_webtransport_listener(webtransport_listen(&wt_cert)?)
        .build(kernel)?;

    eprintln!("WASM test server listening on ws://127.0.0.1:{WS_PORT}");
    println!("{{\"ws_addr\": \"127.0.0.1:{WS_PORT}\"}}");
    println!("{{\"wt_spki_sha256_hex\": \"{spki_sha256}\"}}");
    println!("{{\"wt_cert_sha256_hex\": \"{cert_sha256}\"}}");

    server.await?;
    Ok(())
}

/// A P-256 certificate for 127.0.0.1, valid from yesterday for ten days.
fn pinnable_certificate() -> Result<rcgen::CertifiedKey<rcgen::KeyPair>, rcgen::Error> {
    let mut params = rcgen::CertificateParams::new(vec!["127.0.0.1".to_string()])?;
    let today = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("the clock is after 1970")
        .as_secs() as i64
        / 86_400;
    let (year, month, day) = civil_date(today - 1);
    params.not_before = rcgen::date_time_ymd(year, month, day);
    let (year, month, day) = civil_date(today + 10);
    params.not_after = rcgen::date_time_ymd(year, month, day);
    let signing_key = rcgen::KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256)?;
    let cert = params.self_signed(&signing_key)?;
    Ok(rcgen::CertifiedKey { cert, signing_key })
}

/// The date `days` after 1970-01-01 (Hinnant's civil-from-days).
fn civil_date(days: i64) -> (i32, u8, u8) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u8;
    let month = (if mp < 10 { mp + 3 } else { mp - 9 }) as u8;
    let year = (yoe + era * 400 + i64::from(month <= 2)) as i32;
    (year, month, day)
}

#[test]
fn civil_dates_match_the_calendar() {
    assert_eq!(civil_date(0), (1970, 1, 1));
    assert_eq!(civil_date(11_016), (2000, 2, 29));
    assert_eq!(civil_date(20_811), (2026, 12, 24));
}

fn webtransport_listen(
    cert: &rcgen::CertifiedKey<rcgen::KeyPair>,
) -> Result<WebTransportListen, Box<dyn std::error::Error>> {
    Ok(WebTransportListen {
        addr: format!("127.0.0.1:{WT_PORT}").parse()?,
        certificate_chain_der: vec![cert.cert.der().to_vec()],
        private_key_pkcs8_der: cert.signing_key.serialize_der(),
        // Test values: noticed within the browser test's deadline.
        timings: WebTransportTimings {
            keep_alive: std::time::Duration::from_secs(2),
            max_idle: std::time::Duration::from_secs(10),
        },
    })
}
