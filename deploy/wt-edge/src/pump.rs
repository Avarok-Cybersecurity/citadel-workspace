//! One session's relay: the client's byte stream to the workspace's WebSocket and back, under the
//! session's byte rate and idle cap. Generic over the two ends so the tests drive it with
//! in-memory streams and a real WebSocket alike.
//!
//! The bytes are the Citadel session's ciphertext. The relay neither parses nor frames them: a
//! WebSocket message boundary carries no meaning on this link (the SDK reads it as a byte
//! stream), so each read becomes one binary message.

use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::time::{Duration, Instant};

use futures_util::{Sink, SinkExt, Stream, StreamExt};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio_tungstenite::tungstenite::{Error as WsError, Message};

use crate::limits::ByteBucket;
use crate::metrics::{Ended, Metrics};
use crate::settings::{Limits, CHUNK_BYTES};

/// When the session last relayed a byte (or a pair side a datagram), in milliseconds since
/// `start`.
pub(crate) struct Activity {
    start: Instant,
    last_ms: AtomicU64,
}

impl Activity {
    pub(crate) fn new() -> Self {
        Self {
            start: Instant::now(),
            last_ms: AtomicU64::new(0),
        }
    }
    pub(crate) fn touch(&self) {
        let ms = u64::try_from(self.start.elapsed().as_millis()).unwrap_or(u64::MAX);
        self.last_ms.store(ms, Relaxed);
    }
    pub(crate) fn quiet_for(&self) -> Duration {
        self.start
            .elapsed()
            .saturating_sub(Duration::from_millis(self.last_ms.load(Relaxed)))
    }
}

/// Relays until either side closes, the session goes idle, or an error; says which.
pub async fn relay<R, W, S>(
    mut client_rx: R,
    mut client_tx: W,
    upstream: S,
    limits: &Limits,
    metrics: &Metrics,
) -> Ended
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
    S: Stream<Item = Result<Message, WsError>> + Sink<Message, Error = WsError> + Unpin,
{
    let activity = Activity::new();
    let (mut up_tx, mut up_rx) = upstream.split();
    let up_tx_lock = tokio::sync::Mutex::new(&mut up_tx);

    let client_to_upstream = async {
        let mut bucket =
            ByteBucket::new(limits.bytes_per_second, limits.burst_bytes, Instant::now());
        let mut buf = vec![0u8; CHUNK_BYTES];
        loop {
            let n = match client_rx.read(&mut buf).await {
                Ok(n) if n > 0 => n,
                // The client finished its stream, or reset it: a page's `WebTransport.close()`
                // resets the session's streams, so a reset is how a browser normally ends one.
                Ok(_) | Err(_) => {
                    let _ = up_tx_lock.lock().await.send(Message::Close(None)).await;
                    return Ended::ClientClosed;
                }
            };
            activity.touch();
            tokio::time::sleep(bucket.take(n as u64, Instant::now())).await;
            let message = Message::Binary(buf[..n].to_vec().into());
            if up_tx_lock.lock().await.send(message).await.is_err() {
                return Ended::Error;
            }
            metrics.bytes_up(n as u64);
        }
    };

    let upstream_to_client = async {
        let mut bucket =
            ByteBucket::new(limits.bytes_per_second, limits.burst_bytes, Instant::now());
        loop {
            let bytes = match up_rx.next().await {
                Some(Ok(Message::Binary(data))) => data.to_vec(),
                Some(Ok(Message::Text(text))) => text.as_bytes().to_vec(),
                Some(Ok(Message::Close(_))) | None => {
                    let _ = client_tx.shutdown().await;
                    return Ended::UpstreamClosed;
                }
                Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Frame(_))) => continue,
                Some(Err(_)) => return Ended::Error,
            };
            activity.touch();
            tokio::time::sleep(bucket.take(bytes.len() as u64, Instant::now())).await;
            if client_tx.write_all(&bytes).await.is_err() || client_tx.flush().await.is_err() {
                return Ended::Error;
            }
            metrics.bytes_down(bytes.len() as u64);
        }
    };

    let keep_upstream_open = async {
        let mut tick = tokio::time::interval(limits.upstream_ping_interval);
        tick.tick().await;
        loop {
            tick.tick().await;
            if up_tx_lock
                .lock()
                .await
                .send(Message::Ping(Vec::new().into()))
                .await
                .is_err()
            {
                return Ended::Error;
            }
        }
    };

    let idle = async {
        loop {
            let quiet = activity.quiet_for();
            if quiet >= limits.idle_timeout {
                return Ended::Idle;
            }
            tokio::time::sleep(limits.idle_timeout - quiet).await;
        }
    };

    tokio::select! {
        ended = client_to_upstream => ended,
        ended = upstream_to_client => ended,
        ended = keep_upstream_open => ended,
        ended = idle => ended,
    }
}
