//! The legacy wss bridge: TLS only, its certificate's name only. Removed with it.

use super::*;
use crate::io_interface::local_owner::{OwnerCheck, NOT_YOUR_AGENT};
use crate::io_interface::origin_policy::OriginPolicy;
use crate::io_interface::websockets::owner_refusal_tests::someone_elses;
use crate::io_interface::websockets::WebSocketInterface;
use crate::io_interface::IOInterface;
use std::net::SocketAddr;
use std::time::Duration;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::{Error as TungsteniteError, Message};

const HOSTED: &str = "https://work.avarok.net";
const NAME: &str = "local.test";

/// A self-signed certificate made here, so the test cannot be satisfied by the shipped one.
fn certificate() -> (String, String) {
    let cert = rcgen::generate_simple_self_signed(vec![NAME.to_string()]).unwrap();
    (cert.cert.pem(), cert.signing_key.serialize_pem())
}

async fn bridged_listener(chain: &str, key: &str) -> SocketAddr {
    bridged(chain, key, OwnerCheck::same_user_in_tests().unwrap()).await
}

async fn bridged(chain: &str, key: &str, owners: OwnerCheck) -> SocketAddr {
    let bridge = LegacyWssBridge::new(chain.as_bytes(), key.as_bytes(), NAME, ring())
        .expect("a usable pair");
    let mut interface = WebSocketInterface::new_loopback(
        "127.0.0.1:0".parse().unwrap(),
        OriginPolicy::parse(HOSTED).unwrap(),
        Some(bridge),
        owners,
    )
    .await
    .unwrap();
    let bound = interface.local_addr().unwrap();
    tokio::spawn(async move { while interface.next_connection().await.is_some() {} });
    bound
}

/// A WebSocket over TLS naming `authority`; Ok, or the refusal's HTTP status.
async fn dial_tls(chain: &str, bound: SocketAddr, authority: &str) -> Result<(), StatusCode> {
    open_tls(chain, bound, authority).await.map(drop)
}

type Page = tokio_tungstenite::WebSocketStream<
    tokio_rustls::client::TlsStream<citadel_io::tokio::net::TcpStream>,
>;

async fn open_tls(chain: &str, bound: SocketAddr, authority: &str) -> Result<Page, StatusCode> {
    let mut roots = tokio_rustls::rustls::RootCertStore::empty();
    for c in rustls_pemfile::certs(&mut chain.as_bytes()) {
        roots.add(c.unwrap()).unwrap();
    }
    let config = tokio_rustls::rustls::ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let tcp = citadel_io::tokio::net::TcpStream::connect(bound)
        .await
        .unwrap();
    let tls = tokio_rustls::TlsConnector::from(std::sync::Arc::new(config))
        .connect(NAME.try_into().unwrap(), tcp)
        .await
        .expect("the bridge completes a TLS handshake");
    let mut request = format!("ws://{authority}/").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("Origin", HOSTED.parse().unwrap());
    match tokio_tungstenite::client_async(request, tls).await {
        Ok((page, _)) => Ok(page),
        Err(TungsteniteError::Http(response)) => Err(response.status()),
        Err(other) => panic!("neither completed nor refused: {other}"),
    }
}

/// The bridge asks whose connection it is like every other way in, and tells the page the same.
#[tokio::test]
async fn another_users_page_is_turned_away_from_the_bridge() {
    let (chain, key) = certificate();
    let bound = bridged(&chain, &key, someone_elses()).await;
    let authority = format!("{NAME}:{}", bound.port());
    let mut socket = open_tls(&chain, bound, &authority).await.unwrap();
    match futures::StreamExt::next(&mut socket).await {
        Some(Ok(Message::Close(Some(told)))) => assert_eq!(u16::from(told.code), NOT_YOUR_AGENT),
        other => panic!("told {other:?}"),
    }
}

async fn dial_plain(bound: SocketAddr) -> bool {
    let mut request = format!("ws://127.0.0.1:{}/", bound.port())
        .into_client_request()
        .unwrap();
    request
        .headers_mut()
        .insert("Origin", HOSTED.parse().unwrap());
    tokio::time::timeout(
        Duration::from_secs(5),
        tokio_tungstenite::connect_async(request),
    )
    .await
    .expect("bounded")
    .is_ok()
}

#[tokio::test]
async fn the_bridge_serves_tls_and_pages_never_reach_the_plain_side() {
    let (chain, key) = certificate();
    let bound = bridged_listener(&chain, &key).await;
    let authority = format!("{NAME}:{}", bound.port());
    assert_eq!(
        dial_tls(&chain, bound, &authority).await,
        Ok(()),
        "old UIs over the bridge"
    );
    assert!(
        !dial_plain(bound).await,
        "the plain side of the port is the native path, refused to any request with an Origin"
    );
}

#[tokio::test]
async fn the_bridge_admits_only_its_name() {
    let (chain, key) = certificate();
    let bound = bridged_listener(&chain, &key).await;
    assert_eq!(
        dial_tls(&chain, bound, &format!("{NAME}:{}", bound.port())).await,
        Ok(())
    );
    assert_eq!(
        dial_tls(&chain, bound, &format!("127.0.0.1:{}", bound.port())).await,
        Err(StatusCode::FORBIDDEN)
    );
}

/// Without the bridge (after its removal), a ClientHello is never served.
#[tokio::test]
async fn a_listener_without_the_bridge_never_completes_tls() {
    let (chain, _key) = certificate();
    let mut interface = WebSocketInterface::new_loopback(
        "127.0.0.1:0".parse().unwrap(),
        OriginPolicy::parse(HOSTED).unwrap(),
        None,
        OwnerCheck::same_user_in_tests().unwrap(),
    )
    .await
    .unwrap();
    let bound = interface.local_addr().unwrap();
    tokio::spawn(async move { while interface.next_connection().await.is_some() {} });
    let mut roots = tokio_rustls::rustls::RootCertStore::empty();
    for c in rustls_pemfile::certs(&mut chain.as_bytes()) {
        roots.add(c.unwrap()).unwrap();
    }
    let config = tokio_rustls::rustls::ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let tcp = citadel_io::tokio::net::TcpStream::connect(bound)
        .await
        .unwrap();
    let handshake = tokio_rustls::TlsConnector::from(std::sync::Arc::new(config))
        .connect(NAME.try_into().unwrap(), tcp);
    let outcome = tokio::time::timeout(Duration::from_secs(5), handshake).await;
    assert!(
        matches!(outcome, Ok(Err(_))),
        "TLS must fail promptly without the bridge"
    );
}

/// This workspace's one TLS provider (its rustls has the ring feature alone); the shipped agent
/// passes its own (citadel-workspace-internal-service/src/agent_tls.rs).
fn ring() -> std::sync::Arc<tokio_rustls::rustls::crypto::CryptoProvider> {
    std::sync::Arc::new(tokio_rustls::rustls::crypto::aws_lc_rs::default_provider())
}
