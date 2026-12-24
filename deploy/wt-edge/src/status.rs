//! The status socket: `GET /healthz` for a health check, `GET /metrics` for a scraper, and
//! `GET /load` for the relay's heartbeat to the control plane (deploy/turn), which chooses relays
//! for clients by it.
//! Plain HTTP on a private port that must never be published; it answers those two paths only.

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
            let kind = if body.starts_with('{') {
                "application/json"
            } else {
                "text/plain; version=0.0.4"
            };
            let response = format!(
                "HTTP/1.1 {status}\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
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
            let sessions = shared.metrics.render(shared.admission.active());
            let pairs = shared.pair_metrics.render(shared.pair_pool.active());
            ("200 OK", sessions + &pairs)
        }
        b"GET /load HTTP/1.1" | b"GET /load HTTP/1.0" => ("200 OK", load(shared)),
        _ => ("404 Not Found", String::new()),
    }
}

/// `{"active","max","refused_total"}`: sessions now (the admission state is their SSOT), the cap,
/// and refusals since start, from which the reader can tell a full edge from a quiet one.
pub fn load(shared: &Shared) -> String {
    format!(
        "{{\"active\":{},\"max\":{},\"refused_total\":{}}}",
        shared.admission.active(),
        shared.limits.max_sessions,
        shared.metrics.refused_total()
    )
}
