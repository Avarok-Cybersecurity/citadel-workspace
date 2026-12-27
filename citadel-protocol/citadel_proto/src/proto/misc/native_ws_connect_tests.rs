use super::*;
use citadel_io::tokio::io::{AsyncReadExt, AsyncWriteExt};
use citadel_io::tokio::net::TcpListener;
use citadel_io::WebSocketEndpoint;
use futures::{SinkExt, StreamExt};
use std::sync::Mutex;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

/// What the server saw of the client's handshake.
#[derive(Default, Debug)]
struct Seen {
    sni: Option<String>,
    host: Option<String>,
    path: Option<String>,
}

fn run<F: std::future::Future>(f: F) -> F::Output {
    citadel_io::tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(f)
}

/// A TLS-terminating WebSocket echo server with a self-signed certificate, standing in for an
/// HTTP edge. It echoes one binary frame.
async fn wss_echo_server() -> (
    u16,
    citadel_io::tokio::task::JoinHandle<Result<Seen, String>>,
) {
    let own = citadel_wire::tls::create_server_self_signed_config().unwrap();
    wss_echo_server_with(own.tls_acceptor).await
}

async fn wss_echo_server_with(
    acceptor: citadel_wire::exports::tokio_rustls::TlsAcceptor,
) -> (
    u16,
    citadel_io::tokio::task::JoinHandle<Result<Seen, String>>,
) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let handle = citadel_io::tokio::spawn(async move {
        let (tcp, _) = listener.accept().await.map_err(|e| e.to_string())?;
        let tls = acceptor.accept(tcp).await.map_err(|e| e.to_string())?;
        let seen = Arc::new(Mutex::new(Seen {
            sni: tls.get_ref().1.server_name().map(str::to_string),
            ..Default::default()
        }));
        let seen_in_handshake = seen.clone();
        #[allow(clippy::result_large_err)] // tungstenite's callback signature, not ours
        let mut ws =
            tokio_tungstenite::accept_hdr_async(tls, move |req: &Request, resp: Response| {
                let mut seen = seen_in_handshake.lock().unwrap();
                seen.host = req
                    .headers()
                    .get("host")
                    .and_then(|h| h.to_str().ok())
                    .map(str::to_string);
                seen.path = Some(req.uri().path().to_string());
                Ok(resp)
            })
            .await
            .map_err(|e| e.to_string())?;
        let frame = ws
            .next()
            .await
            .ok_or("no frame")?
            .map_err(|e| e.to_string())?;
        ws.send(frame).await.map_err(|e| e.to_string())?;
        let seen = std::mem::take(&mut *seen.lock().unwrap());
        Ok(seen)
    });
    (port, handle)
}

#[test]
fn wss_presents_the_url_host_as_sni_and_host_header() {
    run(async {
        let (port, server) = wss_echo_server().await;
        let endpoint = WebSocketEndpoint::parse(&format!("wss://localhost:{port}/acme")).unwrap();
        let skip_verify = NativeClientConfig::accepting_any_certificate();

        let mut stream = c2s_connect_endpoint(
            None,
            &endpoint,
            &skip_verify,
            citadel_io::CertVerification::SelfSignedAccepted,
            citadel_types::proto::NO_IPV6_HEAD_START,
        )
        .await
        .expect("wss dial with verification skipped");
        assert!(matches!(stream, GenericNetworkStream::WebSocket(..)));
        stream.write_all(b"ping").await.unwrap();
        stream.flush().await.unwrap();
        let mut echoed = [0u8; 4];
        stream.read_exact(&mut echoed).await.unwrap();
        assert_eq!(&echoed, b"ping");

        let seen = server.await.unwrap().expect("server side");
        assert_eq!(seen.sni.as_deref(), Some("localhost"));
        assert_eq!(seen.host, Some(format!("localhost:{port}")));
        assert_eq!(seen.path.as_deref(), Some("/acme"));
    });
}

#[test]
fn wss_verifies_the_edge_certificate_unless_told_not_to() {
    run(async {
        let (port, server) = wss_echo_server().await;
        let endpoint = WebSocketEndpoint::parse(&format!("wss://localhost:{port}/acme")).unwrap();
        let native_roots = citadel_wire::tls::load_native_certs_async().await.unwrap();
        let verifying = NativeClientConfig::new(Arc::new(
            citadel_wire::tls::create_rustls_client_config(&native_roots).unwrap(),
        ));

        let refused = c2s_connect_endpoint(
            None,
            &endpoint,
            &verifying,
            citadel_io::CertVerification::Required,
            citadel_types::proto::NO_IPV6_HEAD_START,
        )
        .await;
        assert!(
            refused.is_err(),
            "a self-signed edge must be refused under the native roots"
        );
        assert!(server.await.unwrap().is_err());
    });
}

/// A saved address says only where to dial (`citadel_io::egress::remember`). Nobody answers
/// for a name under `.invalid`, so each dial here goes by the saved one.
#[test]
fn whoever_answers_at_a_saved_address_must_show_the_servers_own_certificate() {
    use citadel_wire::pq_tls::{ours_listener, self_signed, server_config, SelfSignedKey};
    run(async {
        for (shows, accepted) in [("acme.invalid", true), ("other.invalid", false)] {
            let (cert, key) = self_signed(vec![shows.to_string()], SelfSignedKey::MlDsa65).unwrap();
            let trusted = NativeClientConfig::new(Arc::new(
                citadel_wire::tls::create_rustls_client_config(&[&cert]).unwrap(),
            ));
            let (cert, key) =
                citadel_wire::misc::cert_and_priv_key_der_to_quic_keys(&cert, &key).unwrap();
            let config = server_config(ours_listener(), vec![cert], key).unwrap();
            let (port, server) = wss_echo_server_with(Arc::new(config).into()).await;
            let endpoint =
                WebSocketEndpoint::parse(&format!("wss://acme.invalid:{port}/")).unwrap();
            let there = std::net::SocketAddr::from(([127, 0, 0, 1], port));
            let dial = || {
                c2s_connect_endpoint(
                    None,
                    &endpoint,
                    &trusted,
                    citadel_io::CertVerification::Required,
                    citadel_types::proto::NO_IPV6_HEAD_START,
                )
            };
            let unknown = dial().await.expect_err("nothing is saved");
            assert_ne!(
                unknown.kind(),
                io::ErrorKind::ConnectionRefused,
                "{unknown}"
            );

            citadel_io::egress::remember("acme.invalid", port, vec![there]);
            let dialled = dial().await;
            assert_eq!(dialled.is_ok(), accepted, "{shows}: {:?}", dialled.err());
            drop(dialled);
            let refused = server.await.unwrap().is_err();
            assert!(refused, "{shows}: no frame came");
        }
    });
}
