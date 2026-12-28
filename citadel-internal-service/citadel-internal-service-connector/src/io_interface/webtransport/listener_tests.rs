//! The listener end to end with wtransport's own client, which applies the browsers' rules for
//! a pinned certificate (hash match, ECDSA P-256, at most two weeks): admission, framing, the
//! announcements, and a switch of certificate under a live session.
use super::certs::{hex, CertHash, StoredCert};
use super::frame_codec::{read_frame, write_frame};
use super::*;
use citadel_io::tokio;
use futures::{SinkExt, StreamExt};
use wtransport::tls::Sha256Digest;
use wtransport::{ClientConfig, Connection};

pub(super) const HOSTED: &str = "https://work.avarok.net";
const ASK: &str =
    r#"{"Request":{"GetSessions":{"request_id":"7d0c7e0e-3f7a-4a51-9a51-1f4c4f6c0e01"}}}"#;

fn now() -> u64 {
    certs::driver::now_unix()
}

/// A successor's hash for a test that does not switch to it.
const SUCCESSOR: CertHash = [7; 32];

fn listener(served: StoredCert) -> (WebTransportInterface, watch::Sender<ServedCerts>) {
    let (tx, rx) = watch::channel(ServedCerts {
        served,
        next: SUCCESSOR,
    });
    let iface = served_to(OwnerCheck::same_user_in_tests().unwrap(), rx);
    (iface, tx)
}

pub(super) fn served_to(
    owners: OwnerCheck,
    certs: watch::Receiver<ServedCerts>,
) -> WebTransportInterface {
    let origins = OriginPolicy::parse(HOSTED).unwrap();
    WebTransportInterface::bind(0, origins, owners, certs, ring()).unwrap()
}

pub(super) async fn dial(
    port: u16,
    hashes: &[CertHash],
    path: &str,
    origin: Option<&str>,
) -> Result<Connection, String> {
    let config = ClientConfig::builder()
        .with_bind_default()
        .with_server_certificate_hashes(hashes.iter().map(|h| Sha256Digest::new(*h)))
        .build();
    let endpoint = wtransport::Endpoint::client(config).map_err(|e| e.to_string())?;
    let mut options =
        wtransport::endpoint::ConnectOptions::builder(format!("https://127.0.0.1:{port}{path}"));
    if let Some(origin) = origin {
        options = options.add_header("origin", origin);
    }
    endpoint
        .connect(options.build())
        .await
        .map_err(|e| e.to_string())
}

async fn announced(conn: &Connection) -> serde_json::Value {
    let mut uni = conn.accept_uni().await.unwrap();
    serde_json::from_slice(&read_frame(&mut uni).await.unwrap().unwrap()).unwrap()
}

#[tokio::test]
async fn a_listed_page_exchanges_frames_and_learns_the_hash() {
    let cert = StoredCert::mint(now()).unwrap();
    let (mut iface, _tx) = listener(cert.clone());
    let port = iface.port();
    let accepted = tokio::spawn(async move { (iface.next_connection().await.unwrap(), iface) });

    let conn = dial(port, &[cert.hash()], admission::SESSION_PATH, Some(HOSTED))
        .await
        .unwrap();
    let (mut send, mut recv) = conn.open_bi().await.unwrap().await.unwrap();
    write_frame(&mut send, ASK.as_bytes()).await.unwrap();
    let ((mut sink, mut stream), _iface) = accepted.await.unwrap();

    assert_eq!(WebTransportInterface::handshake_origin(&sink), Some(HOSTED));
    let got = stream.next().await.unwrap().unwrap();
    assert_eq!(
        serde_json::to_value(&got).unwrap(),
        serde_json::from_str::<serde_json::Value>(ASK).unwrap()
    );
    sink.send(got).await.unwrap();
    assert_eq!(
        read_frame(&mut recv).await.unwrap().unwrap(),
        ASK.as_bytes()
    );
    assert_eq!(
        announced(&conn).await,
        serde_json::json!({"v": 1, "hashes": [hex(&cert.hash()), hex(&SUCCESSOR)]})
    );
}

#[tokio::test]
async fn refusals_never_become_connections() {
    let cert = StoredCert::mint(now()).unwrap();
    let (mut iface, _tx) = listener(cert.clone());
    let port = iface.port();
    let accepted = tokio::spawn(async move { iface.next_connection().await.is_some() });

    let wrong_origin = dial(
        port,
        &[cert.hash()],
        admission::SESSION_PATH,
        Some("https://evil.example"),
    )
    .await;
    let null_origin = dial(port, &[cert.hash()], admission::SESSION_PATH, Some("null")).await;
    let no_origin = dial(port, &[cert.hash()], admission::SESSION_PATH, None).await;
    let wrong_path = dial(port, &[cert.hash()], "/", Some(HOSTED)).await;
    let wrong_hash = dial(
        port,
        &[StoredCert::mint(now()).unwrap().hash()],
        admission::SESSION_PATH,
        Some(HOSTED),
    )
    .await;
    for (what, result) in [
        ("origin", &wrong_origin),
        ("null", &null_origin),
        ("none", &no_origin),
        ("path", &wrong_path),
        ("hash", &wrong_hash),
    ] {
        assert!(result.is_err(), "{what} was admitted");
    }
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        !accepted.is_finished(),
        "no refused session reached the kernel"
    );
}

#[tokio::test]
async fn a_switch_serves_the_next_and_keeps_live_sessions() {
    let first = StoredCert::mint(now()).unwrap();
    let next = StoredCert::mint(now()).unwrap();
    let (mut iface, tx) = listener(first.clone());
    let port = iface.port();
    let kernel = tokio::spawn(async move {
        let mut held = Vec::new();
        while let Some(conn) = iface.next_connection().await {
            held.push(conn);
        }
    });

    let live = dial(port, &[first.hash()], admission::SESSION_PATH, Some(HOSTED))
        .await
        .unwrap();
    let (mut live_send, _live_recv) = live.open_bi().await.unwrap().await.unwrap();
    write_frame(&mut live_send, ASK.as_bytes()).await.unwrap();
    let mut live_uni = live.accept_uni().await.unwrap();
    read_frame(&mut live_uni).await.unwrap();

    tx.send_replace(ServedCerts {
        served: first.clone(),
        next: next.hash(),
    });
    let told: serde_json::Value =
        serde_json::from_slice(&read_frame(&mut live_uni).await.unwrap().unwrap()).unwrap();
    assert_eq!(
        told["hashes"],
        serde_json::json!([hex(&first.hash()), hex(&next.hash())])
    );

    tx.send_replace(ServedCerts {
        served: next.clone(),
        next: [9; 32],
    });
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        dial(port, &[first.hash()], admission::SESSION_PATH, Some(HOSTED))
            .await
            .is_err(),
        "the old hash alone no longer connects"
    );
    assert!(
        dial(
            port,
            &[first.hash(), next.hash()],
            admission::SESSION_PATH,
            Some(HOSTED)
        )
        .await
        .is_ok(),
        "a page holding both connects"
    );
    write_frame(&mut live_send, ASK.as_bytes())
        .await
        .expect("the live session survives the switch");
    kernel.abort();
}

#[tokio::test]
async fn a_session_that_never_opens_its_control_stream_is_closed() {
    let cert = StoredCert::mint(now()).unwrap();
    let (mut iface, _tx) = listener(cert.clone());
    let port = iface.port();
    let kernel = tokio::spawn(async move { iface.next_connection().await.is_some() });
    let idle = dial(port, &[cert.hash()], admission::SESSION_PATH, Some(HOSTED))
        .await
        .unwrap();
    let mut uni = idle
        .accept_uni()
        .await
        .expect("announced before any control stream");
    assert!(read_frame(&mut uni).await.unwrap().is_some());
    tokio::time::timeout(HANDSHAKE_TIMEOUT + Duration::from_secs(5), idle.closed())
        .await
        .expect("the agent closes a session with no control stream");
    assert!(!kernel.is_finished(), "and it never reached the kernel");
}

/// A closed endpoint ends the accept loop: wtransport's own accept panics on one, and a runtime
/// shutting down closes it while the loop can still be polled.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_accept_loop_ends_when_its_endpoint_closes() {
    let (iface, certs) = listener(StoredCert::mint(now()).unwrap());
    let endpoint = iface.endpoint.clone().unwrap();
    let (tx, _rx) = unbounded_channel();
    let accepting = tokio::spawn(accept_loop(
        endpoint.clone(),
        iface.port(),
        iface.origins.clone(),
        iface.owners.clone(),
        certs.subscribe(),
        tx,
    ));
    endpoint.close(0u32.into(), b"closed");
    let ended = tokio::time::timeout(Duration::from_secs(5), accepting).await;
    assert!(
        matches!(ended, Ok(Ok(()))),
        "the loop did not end: {ended:?}"
    );
}

/// This workspace's one TLS provider (its rustls has the ring feature alone); the shipped agent
/// passes its own (citadel-workspace-internal-service/src/agent_tls.rs).
fn ring() -> std::sync::Arc<super::tls::tls_rustls::crypto::CryptoProvider> {
    std::sync::Arc::new(super::tls::tls_rustls::crypto::aws_lc_rs::default_provider())
}
