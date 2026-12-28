//! The native path through a real loopback listener: plain ws on TCP 127.0.0.1 for the menu-bar
//! app, refused to any request carrying an Origin (every browser sends one), with the Host
//! check kept; and the legacy bridge on the same port, told apart by its TLS first byte.
//!
//! Negative controls (each applied, run red, reverted):
//! - deleting the native arm's `origin.is_some()` refusal (handshake_guard.rs) → the Origin test;
//! - the sniff handing plain TCP to `Arrival::Plain` instead of `Native` (websockets.rs) → the
//!   Origin test (a listed Origin is admitted on `Plain`).

use super::guard_tests::{dial, Outcome};
use super::*;
use tokio_tungstenite::tungstenite::http::StatusCode;

const HOSTED: &str = "https://work.avarok.net";

/// A loopback listener without the bridge (as after its removal); yields one item per
/// connection that reached the service.
async fn loopback() -> (
    SocketAddr,
    citadel_io::tokio::sync::mpsc::UnboundedReceiver<()>,
) {
    let mut interface = WebSocketInterface::new_loopback(
        "127.0.0.1:0".parse().unwrap(),
        OriginPolicy::parse(HOSTED).unwrap(),
        None,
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

#[tokio::test]
async fn a_native_client_without_an_origin_reaches_the_service() {
    let (bound, mut reached) = loopback().await;
    let authority = format!("127.0.0.1:{}", bound.port());
    assert_eq!(dial(bound, &authority, &[]).await, Outcome::Completed);
    assert!(reached.recv().await.is_some());
}

#[tokio::test]
async fn a_request_carrying_an_origin_is_refused_even_a_listed_one() {
    let (bound, mut reached) = loopback().await;
    let authority = format!("127.0.0.1:{}", bound.port());
    for origin in [HOSTED, "https://evil.example"] {
        assert_eq!(
            dial(bound, &authority, &[("origin", origin)]).await,
            Outcome::Refused(StatusCode::FORBIDDEN),
            "{origin}"
        );
    }
    assert!(
        reached.try_recv().is_err(),
        "no refused request reached the service"
    );
}

#[tokio::test]
async fn a_rebound_host_is_refused_on_the_native_path() {
    let (bound, _reached) = loopback().await;
    assert_eq!(
        dial(bound, &format!("evil.example:{}", bound.port()), &[]).await,
        Outcome::Refused(StatusCode::FORBIDDEN)
    );
}
