//! Whose port a page's session is on: asked before anything is read and again once the control
//! stream is open, and not to be left afterwards. The system's answer is scripted; the listener
//! and wtransport's client are real.

use super::certs::StoredCert;
use super::frame_codec::write_frame;
use super::tests::{dial, served_to, HOSTED};
use super::*;
use crate::io_interface::local_owner::{ConnectionOwners, Lookup};
use citadel_io::tokio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

const ME: u32 = 501;

/// Answers the `n`th question from its list, then the last one again.
struct InTurn(Vec<u32>, Arc<AtomicUsize>);
impl ConnectionOwners for InTurn {
    fn owners(&mut self, asked: &[Connection]) -> Vec<Lookup> {
        asked
            .iter()
            .map(|_| {
                let n = self.1.fetch_add(1, Ordering::SeqCst);
                Ok(vec![self.0[n.min(self.0.len() - 1)]])
            })
            .collect()
    }
}

struct Served {
    cert: StoredCert,
    port: u16,
    asked: Arc<AtomicUsize>,
    reached: UnboundedReceiver<()>,
    _certs: watch::Sender<ServedCerts>,
}

fn serve(owners: Vec<u32>) -> Served {
    let cert = StoredCert::mint(certs::driver::now_unix()).unwrap();
    let (certs, rx) = watch::channel(ServedCerts {
        served: cert.clone(),
        next: [7; 32],
    });
    let asked = Arc::new(AtomicUsize::new(0));
    let check = OwnerCheck::asking(InTurn(owners, asked.clone()), ME).unwrap();
    let mut iface = served_to(check, rx);
    let port = iface.port();
    let (tx, reached) = unbounded_channel();
    tokio::spawn(async move {
        while iface.next_connection().await.is_some() {
            let _ = tx.send(());
        }
    });
    Served {
        cert,
        port,
        asked,
        reached,
        _certs: certs,
    }
}

async fn never(reached: &mut UnboundedReceiver<()>) -> bool {
    timeout(Duration::from_millis(300), reached.recv())
        .await
        .is_err()
}

#[tokio::test]
async fn another_users_session_is_refused_before_its_handshake_and_at_once() {
    let mut served = serve(vec![502]);
    let start = Instant::now();
    let hash = served.cert.hash();
    let refused = dial(served.port, &[hash], admission::SESSION_PATH, Some(HOSTED)).await;
    assert!(refused.is_err());
    assert!(
        start.elapsed() < Duration::from_secs(1),
        "{:?}",
        start.elapsed()
    );
    assert_eq!(served.asked.load(Ordering::SeqCst), 1);
    assert!(never(&mut served.reached).await);
}

#[tokio::test]
async fn a_port_that_changed_hands_during_the_handshake_is_refused() {
    let mut served = serve(vec![ME, 502]);
    let hash = served.cert.hash();
    let page = dial(served.port, &[hash], admission::SESSION_PATH, Some(HOSTED))
        .await
        .unwrap();
    let (mut send, _recv) = page.open_bi().await.unwrap().await.unwrap();
    let _ = write_frame(&mut send, b"{}").await;
    timeout(Duration::from_secs(5), page.closed())
        .await
        .expect("the session is closed");
    assert!(never(&mut served.reached).await);
}

#[tokio::test]
async fn this_users_session_is_asked_about_twice_and_served() {
    let mut served = serve(vec![ME]);
    let hash = served.cert.hash();
    let page = dial(served.port, &[hash], admission::SESSION_PATH, Some(HOSTED))
        .await
        .unwrap();
    let (mut send, _recv) = page.open_bi().await.unwrap().await.unwrap();
    write_frame(&mut send, b"{}").await.unwrap();
    timeout(Duration::from_secs(5), served.reached.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(served.asked.load(Ordering::SeqCst), 2);
}

/// The port that was checked is the port that stays: from a new one, nothing is heard.
#[tokio::test]
async fn a_session_cannot_move_to_another_port() {
    let cert = StoredCert::mint(certs::driver::now_unix()).unwrap();
    let certs = ServedCerts {
        served: cert.clone(),
        next: [7; 32],
    };
    let provider = Arc::new(tls::tls_rustls::crypto::aws_lc_rs::default_provider());
    let listener =
        LoopbackEndpoint::bind(0, &server_config(0, &certs, &provider).unwrap()).unwrap();
    let to = listener.local_addr().unwrap();
    let config = wtransport::ClientConfig::builder()
        .with_bind_default()
        .with_server_certificate_hashes([wtransport::tls::Sha256Digest::new(cert.hash())])
        .build();
    let mut client = quinn::Endpoint::client("127.0.0.1:0".parse().unwrap()).unwrap();
    client.set_default_client_config(config.quic_config().clone());
    let accepted = tokio::spawn(async move {
        let incoming = listener.accept().await.unwrap();
        (incoming.accept().unwrap().await.unwrap(), listener)
    });
    let page = client.connect(to, "localhost").unwrap().await.unwrap();
    let (agent, _listener) = accepted.await.unwrap();
    let before = agent.remote_address();

    let heard = |bytes: &'static [u8]| {
        let (page, agent) = (page.clone(), agent.clone());
        async move {
            let mut uni = page.open_uni().await.unwrap();
            uni.write_all(bytes).await.unwrap();
            uni.finish().unwrap();
            timeout(Duration::from_secs(2), agent.accept_uni())
                .await
                .is_ok()
        }
    };
    assert!(heard(b"before").await, "the control: its own port is heard");
    client
        .rebind(std::net::UdpSocket::bind("127.0.0.1:0").unwrap())
        .unwrap();
    assert!(
        !heard(b"after").await,
        "a session moved to a port nobody checked"
    );
    assert_eq!(agent.remote_address(), before);
}
