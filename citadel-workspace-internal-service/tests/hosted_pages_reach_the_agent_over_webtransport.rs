//! The shipped binary, on a throwaway port and a scratch data directory, as a hosted page meets
//! it: WebTransport on UDP 127.0.0.1 under a certificate the agent minted, pinned by the hash in
//! the link file the menu-bar app opens the page with. Frames both ways, the announcement, the
//! refusals, loopback-only binding, 0600 key files, and the same certificate after a restart.
//! And the menu-bar app's native path on TCP: plain ws, refused to any request with an Origin.

mod support;

use citadel_internal_service_test_common::get_free_port;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use wtransport::tls::Sha256Digest;
use wtransport::{ClientConfig, Connection, Endpoint};

const HOSTED: &str = "https://work.avarok.net";
const PATH: &str = "/citadel-agent/v1";
const WITHIN: Duration = Duration::from_secs(60);

struct Agent(Child);
impl Drop for Agent {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn start(port: u16, root: &Path) -> Agent {
    let data = root.join("data");
    let args = support::without(
        support::launcher(&format!("127.0.0.1:{port}"), &data),
        "--allowed-origins",
    );
    let mut command = Command::new(support::AGENT);
    let child = support::without_agent_env(&mut command)
        .args(args)
        .args(["--allowed-origins", HOSTED])
        .env("HOME", root.join("home"))
        .env("TMPDIR", root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("the agent binary runs");
    Agent(child)
}

fn link_file(root: &Path) -> PathBuf {
    root.join("data").join("loopback-wt").join("link")
}

fn wait_for_link(root: &Path) -> String {
    let deadline = Instant::now() + WITHIN;
    loop {
        if let Ok(text) = std::fs::read_to_string(link_file(root)) {
            if text.ends_with('\n') {
                return text.trim_end().to_string();
            }
        }
        assert!(
            Instant::now() < deadline,
            "the agent wrote no link within {WITHIN:?}"
        );
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn digest(hex: &str) -> Sha256Digest {
    let bytes: Vec<u8> = (0..32)
        .map(|i| u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap())
        .collect();
    Sha256Digest::new(bytes.try_into().unwrap())
}

async fn dial(port: u16, hash: &str, origin: &str) -> Result<Connection, String> {
    let config = ClientConfig::builder()
        .with_bind_default()
        .with_server_certificate_hashes([digest(hash)])
        .build();
    let endpoint = Endpoint::client(config).map_err(|e| e.to_string())?;
    let options =
        wtransport::endpoint::ConnectOptions::builder(format!("https://127.0.0.1:{port}{PATH}"))
            .add_header("origin", origin)
            .build();
    endpoint.connect(options).await.map_err(|e| e.to_string())
}

/// `dial` for a page that should get in, retried while a just-started agent binds.
async fn dial_admitted(port: u16, hash: &str) -> Connection {
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        match dial(port, hash, HOSTED).await {
            Ok(c) => return c,
            Err(e) if Instant::now() < deadline => {
                let _ = e;
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
            Err(e) => panic!("the hosted page was not admitted: {e}"),
        }
    }
}

/// The status line the agent answers a WebSocket upgrade on TCP 127.0.0.1 with, as the menu-bar
/// app (no Origin) or a page (`origin`) would send it.
fn upgrade_status(port: u16, origin: Option<&str>) -> String {
    use std::io::{Read, Write};
    let mut tcp = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
    tcp.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let origin = origin
        .map(|o| format!("Origin: {o}\r\n"))
        .unwrap_or_default();
    write!(
        tcp,
        "GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
         Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n{origin}\r\n"
    )
    .unwrap();
    let mut head = [0u8; 12];
    tcp.read_exact(&mut head).unwrap();
    String::from_utf8_lossy(&head).into_owned()
}

async fn read_frame(recv: &mut wtransport::RecvStream) -> serde_json::Value {
    let mut header = [0u8; 4];
    recv.read_exact(&mut header).await.unwrap();
    let mut body = vec![0u8; u32::from_be_bytes(header) as usize];
    recv.read_exact(&mut body).await.unwrap();
    serde_json::from_slice(&body).unwrap()
}

async fn write_frame(send: &mut wtransport::SendStream, text: &str) {
    send.write_all(&(text.len() as u32).to_be_bytes())
        .await
        .unwrap();
    send.write_all(text.as_bytes()).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_hosted_page_reaches_the_agent_over_webtransport() {
    let port = get_free_port();
    let root = std::env::temp_dir().join(format!("wt-agent-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("home")).unwrap();
    let agent = start(port, &root);

    let link = wait_for_link(&root);
    let (link_port, hash) = link.split_once('.').expect("<port>.<hash>");
    assert_eq!(link_port, port.to_string());
    assert_eq!(hash.len(), 64);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |p: PathBuf| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        let dir = root.join("data").join("loopback-wt");
        assert_eq!(mode(dir.clone()), 0o700);
        assert_eq!(mode(dir.join("current.pem")), 0o600);
        assert_eq!(
            mode(dir.join("next.pem")),
            0o600,
            "the successor is kept from the start"
        );
        assert_eq!(mode(dir.join("link")), 0o600);
    }

    let conn = dial_admitted(port, hash).await;
    let mut notices = conn.accept_uni().await.unwrap();
    let announced = read_frame(&mut notices).await;
    let hashes = announced["hashes"].as_array().expect("hashes");
    assert_eq!(
        hashes.len(),
        2,
        "the served hash and its successor's: {announced}"
    );
    assert_eq!(hashes[0], hash);
    let (mut send, mut recv) = conn.open_bi().await.unwrap().await.unwrap();
    write_frame(
        &mut send,
        r#"{"Request":{"GetSessions":{"request_id":"7d0c7e0e-3f7a-4a51-9a51-1f4c4f6c0e01"}}}"#,
    )
    .await;
    let answered = tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            let frame = read_frame(&mut recv).await;
            if frame.to_string().contains("GetSessionsResponse") {
                return frame;
            }
        }
    })
    .await
    .expect("the agent answers over the control stream");
    assert!(answered
        .to_string()
        .contains("7d0c7e0e-3f7a-4a51-9a51-1f4c4f6c0e01"));

    // Only the app's own pages: not a stranger's, not a published page's.
    for origin in ["https://evil.example", "https://acme.published.example"] {
        assert!(dial(port, hash, origin).await.is_err(), "{origin}");
        assert_eq!(upgrade_status(port, Some(origin)), "HTTP/1.1 403");
    }
    assert_eq!(
        upgrade_status(port, None),
        "HTTP/1.1 101",
        "the menu-bar app's native path"
    );
    assert_eq!(
        upgrade_status(port, Some(HOSTED)),
        "HTTP/1.1 403",
        "a page on the native path, even a listed one"
    );
    let wrong = "00".repeat(32);
    assert!(
        dial(port, &wrong, HOSTED).await.is_err(),
        "a stale hash does not connect"
    );

    // Loopback only: the UDP socket is bound to 127.0.0.1, never a wildcard or LAN address.
    if let Ok(out) = Command::new("lsof")
        .args([
            "-nP",
            &format!("-iUDP:{port}"),
            "-a",
            "-p",
            &agent.0.id().to_string(),
        ])
        .output()
    {
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(
            text.contains(&format!("127.0.0.1:{port}")),
            "UDP bound on loopback: {text}"
        );
        assert!(
            !text.contains(&format!("*:{port}")),
            "never a wildcard: {text}"
        );
    }
    drop(conn);
    drop(agent);

    let _again = start(port, &root);
    let _reconnected = dial_admitted(port, hash).await;
    assert_eq!(
        wait_for_link(&root),
        link,
        "a restart serves the certificate it kept"
    );
    std::fs::remove_dir_all(&root).ok();
}
