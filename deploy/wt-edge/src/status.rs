//! The status socket: `GET /healthz` for fly's machine check and `GET /metrics` for its scraper.
//! Plain HTTP on a private port that fly.toml never publishes; it answers those two paths only.

use std::sync::Arc;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use crate::edge::Shared;

const MAX_REQUEST_HEAD: usize = 1024;

pub async fn serve(listener: TcpListener, shared: Arc<Shared>) {
    loop {
        let Ok((mut socket, _)) = listener.accept().await else {
            continue;
        };
        let shared = shared.clone();
        tokio::spawn(async move {
            let mut head = [0u8; MAX_REQUEST_HEAD];
            let read =
                tokio::time::timeout(std::time::Duration::from_secs(5), socket.read(&mut head))
                    .await;
            let Ok(Ok(n)) = read else { return };
            let (status, body) = answer(&head[..n], &shared);
            let response = format!(
                "HTTP/1.1 {status}\r\ncontent-type: text/plain; version=0.0.4\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = socket.write_all(response.as_bytes()).await;
        });
    }
}

fn answer(head: &[u8], shared: &Shared) -> (&'static str, String) {
    let line = head
        .split(|b| *b == b'\r' || *b == b'\n')
        .next()
        .unwrap_or_default();
    match line {
        b"GET /healthz HTTP/1.1" | b"GET /healthz HTTP/1.0" => ("200 OK", "ok\n".into()),
        b"GET /metrics HTTP/1.1" | b"GET /metrics HTTP/1.0" => {
            ("200 OK", shared.metrics.render(shared.admission.active()))
        }
        _ => ("404 Not Found", String::new()),
    }
}
