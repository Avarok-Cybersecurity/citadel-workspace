//! The handshake guards (handshake_guard.rs) through a real listener and a real client: what a
//! page, a rebound page and a native client see on the wire. The plain listener is `--no-tls`,
//! the dev container behind its same-origin proxy; the bridge's checks are in
//! legacy_wss_bridge_tests.rs.
//!
//! Negative control: `admit` returning `Ok(None)` first → every `refused` test here goes red
//! (each completes); reverted, green.

use super::*;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::StatusCode;

const HOSTED: &str = "https://work.avarok.net";

/// What the client saw: a connection, or the HTTP status of the refusal.
#[derive(Debug, PartialEq)]
pub(super) enum Outcome {
    Completed,
    Refused(StatusCode),
    Failed(String),
}

/// Dial the listener at `bound`, naming `authority` in the URI (so in Host), with `headers`.
/// Dialling 127.0.0.1 while naming another authority is exactly what DNS rebinding does.
pub(super) async fn dial(
    bound: SocketAddr,
    authority: &str,
    headers: &[(&'static str, &str)],
) -> Outcome {
    let mut request = format!("ws://{authority}/").into_client_request().unwrap();
    for (name, value) in headers {
        request.headers_mut().insert(*name, value.parse().unwrap());
    }
    let tcp = TcpStream::connect(bound).await.expect("connect");
    match tokio_tungstenite::client_async(request, tcp).await {
        Ok(_) => Outcome::Completed,
        Err(TungsteniteError::Http(response)) => Outcome::Refused(response.status()),
        Err(other) => Outcome::Failed(other.to_string()),
    }
}

/// A listener allowing the hosted origin, with its accept loop running; the receiver yields
/// one item per connection that reached the service.
async fn hosted_listener() -> (
    SocketAddr,
    citadel_io::tokio::sync::mpsc::UnboundedReceiver<()>,
) {
    let mut interface = WebSocketInterface::new(
        "127.0.0.1:0".parse().unwrap(),
        OriginPolicy::parse(HOSTED).unwrap(),
        OwnerCheck::same_user_in_tests().unwrap(),
    )
    .await
    .unwrap();
    let bound = interface.local_addr().unwrap();
    let (tx, rx) = unbounded_channel();
    tokio::spawn(async move {
        while interface.next_connection().await.is_some() {
            let _ = tx.send(());
        }
    });
    (bound, rx)
}

async fn assert_refused(headers: &[(&'static str, &str)], authority: impl Fn(u16) -> String) {
    let (bound, mut reached) = hosted_listener().await;
    assert_eq!(
        dial(bound, &authority(bound.port()), headers).await,
        Outcome::Refused(StatusCode::FORBIDDEN)
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(300), reached.recv())
            .await
            .is_err(),
        "a refused handshake still produced a connection"
    );
}

#[tokio::test]
async fn a_listed_page_completes_on_the_proxied_plain_listener() {
    let (bound, mut reached) = hosted_listener().await;
    for host in ["127.0.0.1", "localhost"] {
        let authority = format!("{host}:{}", bound.port());
        assert_eq!(
            dial(bound, &authority, &[("Origin", HOSTED)]).await,
            Outcome::Completed,
            "{host}"
        );
        tokio::time::timeout(Duration::from_secs(5), reached.recv())
            .await
            .expect("the handshake reached the service");
    }
}

#[tokio::test]
async fn a_rebound_host_is_refused() {
    assert_refused(&[("Origin", HOSTED)], |port| format!("evil.example:{port}")).await;
}

#[tokio::test]
async fn a_null_origin_is_refused() {
    assert_refused(&[("Origin", "null")], |port| format!("127.0.0.1:{port}")).await;
}

#[tokio::test]
async fn a_browser_without_an_origin_is_refused() {
    assert_refused(&[("Sec-Fetch-Mode", "websocket")], |port| {
        format!("127.0.0.1:{port}")
    })
    .await;
}

#[tokio::test]
async fn an_unlisted_origin_is_refused() {
    assert_refused(&[("Origin", "https://evil.example")], |port| {
        format!("127.0.0.1:{port}")
    })
    .await;
}

/// The menu-bar app: no Origin, no browser markers.
#[tokio::test]
async fn a_native_client_completes() {
    let (bound, _reached) = hosted_listener().await;
    let authority = format!("127.0.0.1:{}", bound.port());
    assert_eq!(dial(bound, &authority, &[]).await, Outcome::Completed);
}
