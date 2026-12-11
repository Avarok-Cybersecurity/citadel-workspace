//! A TCP proxy whose server-to-client direction runs `latency` behind, in order: what the server
//! sends one session arrives that much later, while what the session sends goes straight through.
//! A test uses it to keep a session from reading a packet until another has acted on its own.

use std::error::Error;
use std::net::SocketAddr;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio::time::Instant;

/// Listens on its own port and relays every connection to `upstream`.
pub async fn slow_downlink(
    upstream: SocketAddr,
    latency: Duration,
) -> Result<SocketAddr, Box<dyn Error>> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    tokio::spawn(async move {
        while let Ok((client, _)) = listener.accept().await {
            tokio::spawn(relay(client, upstream, latency));
        }
    });
    Ok(addr)
}

async fn relay(client: TcpStream, upstream: SocketAddr, latency: Duration) {
    let Ok(server) = TcpStream::connect(upstream).await else {
        return;
    };
    let (mut client_rx, mut client_tx) = client.into_split();
    let (mut server_rx, mut server_tx) = server.into_split();
    let uplink = tokio::io::copy(&mut client_rx, &mut server_tx);
    let (held_tx, mut held_rx) = mpsc::unbounded_channel::<(Instant, Vec<u8>)>();
    let read_down = async move {
        let mut buf = vec![0u8; 64 * 1024];
        while let Ok(n) = server_rx.read(&mut buf).await {
            if n == 0
                || held_tx
                    .send((Instant::now() + latency, buf[..n].to_vec()))
                    .is_err()
            {
                break;
            }
        }
    };
    let write_down = async move {
        while let Some((due, bytes)) = held_rx.recv().await {
            tokio::time::sleep_until(due).await;
            if client_tx.write_all(&bytes).await.is_err() {
                break;
            }
        }
    };
    tokio::select! {
        _ = uplink => {}
        _ = async { tokio::join!(read_down, write_down) } => {}
    }
}
