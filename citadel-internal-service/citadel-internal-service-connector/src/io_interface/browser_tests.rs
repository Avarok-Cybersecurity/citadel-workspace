use super::*;
use crate::io_interface::local_owner::OwnerCheck;
use crate::io_interface::origin_policy::OriginPolicy;
use crate::io_interface::webtransport::admission::SESSION_PATH;
use crate::io_interface::webtransport::certs::driver::now_unix;
use crate::io_interface::webtransport::certs::{ServedCerts, StoredCert};
use citadel_io::tokio;
use citadel_io::tokio::sync::watch;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use wtransport::tls::Sha256Digest;

const HOSTED: &str = "https://work.avarok.net";

#[test]
fn an_interface_with_no_transport_is_refused() {
    assert!(BrowserInterface::new(None, None).is_err());
}

#[tokio::test]
async fn both_members_reach_the_kernel_with_their_origins() {
    let origins = OriginPolicy::parse(HOSTED).unwrap();
    let ws = WebSocketInterface::new(
        "127.0.0.1:0".parse().unwrap(),
        origins.clone(),
        OwnerCheck::same_user_in_tests().unwrap(),
    )
    .await
    .unwrap();
    let ws_port = ws.local_addr().unwrap().port();
    let cert = StoredCert::mint(now_unix()).unwrap();
    let (_tx, rx) = watch::channel(ServedCerts {
        served: cert.clone(),
        next: [7; 32],
    });
    let wt = WebTransportInterface::bind(0, origins, OwnerCheck::any_user(), rx, ring()).unwrap();
    let wt_port = wt.port();
    let mut browser = BrowserInterface::new(Some(ws), Some(wt)).unwrap();
    // The kernel's accept loop: accepting starts with the first `next_connection`.
    let (seen_tx, mut seen) = tokio::sync::mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Some((sink, _stream)) = browser.next_connection().await {
            let kind = if matches!(sink, BrowserSink::Ws(_)) {
                "ws"
            } else {
                "wt"
            };
            let origin = BrowserInterface::handshake_origin(&sink).map(str::to_owned);
            let _ = seen_tx.send((kind, origin, sink));
        }
    });

    let mut request = format!("ws://127.0.0.1:{ws_port}/")
        .into_client_request()
        .unwrap();
    request
        .headers_mut()
        .insert("origin", HOSTED.parse().unwrap());
    let (_ws_client, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let (kind, origin, _ws_sink) = seen.recv().await.unwrap();
    assert_eq!((kind, origin.as_deref()), ("ws", Some(HOSTED)));

    let config = wtransport::ClientConfig::builder()
        .with_bind_default()
        .with_server_certificate_hashes([Sha256Digest::new(cert.hash())])
        .build();
    let endpoint = wtransport::Endpoint::client(config).unwrap();
    let options = wtransport::endpoint::ConnectOptions::builder(format!(
        "https://127.0.0.1:{wt_port}{SESSION_PATH}"
    ))
    .add_header("origin", HOSTED)
    .build();
    let conn = endpoint.connect(options).await.unwrap();
    let (mut control, _) = conn.open_bi().await.unwrap().await.unwrap();
    // A QUIC stream reaches the agent with its first bytes.
    crate::io_interface::webtransport::frame_codec::write_frame(
        &mut control,
        br#"{"Request":{"GetSessions":{"request_id":"7d0c7e0e-3f7a-4a51-9a51-1f4c4f6c0e01"}}}"#,
    )
    .await
    .unwrap();
    let (kind, origin, _wt_sink) = seen.recv().await.unwrap();
    assert_eq!((kind, origin.as_deref()), ("wt", Some(HOSTED)));
}

/// This workspace's one TLS provider (its rustls has the ring feature alone); the shipped agent
/// passes its own (citadel-workspace-internal-service/src/agent_tls.rs).
fn ring() -> std::sync::Arc<tokio_rustls::rustls::crypto::CryptoProvider> {
    std::sync::Arc::new(tokio_rustls::rustls::crypto::aws_lc_rs::default_provider())
}
