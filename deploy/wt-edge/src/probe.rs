//! A measurement session (`/probe`): the client learns whether this path works and how well
//! (dial, handshake, round trip, datagram loss) before anything of its own is moved onto it.
//!
//! The edge answers it alone and never dials a workspace: every datagram is sent back as it came,
//! and so are the bytes of the first bidirectional stream. Both are paced by the session's byte
//! rate, and the session is closed after `probe_max` whatever it carries. An echo is no larger
//! than what it answers, and QUIC has validated the client's address before any of it, so a probe
//! cannot be used to send more to a third party than it was sent.

use std::time::Instant;

use wtransport::Connection;

use crate::limits::ByteBucket;
use crate::metrics::Ended;
use crate::settings::{Limits, CHUNK_BYTES};

/// Echoes until the client closes the session, an error, or `limits.probe_max`.
pub async fn probe(connection: &Connection, limits: &Limits) -> Ended {
    let datagrams = async {
        let mut bucket =
            ByteBucket::new(limits.bytes_per_second, limits.burst_bytes, Instant::now());
        loop {
            let Ok(datagram) = connection.receive_datagram().await else {
                return Ended::ClientClosed;
            };
            let payload = datagram.payload();
            tokio::time::sleep(bucket.take(payload.len() as u64, Instant::now())).await;
            // Too large for the path the edge sees, or the buffer is full: that datagram is lost,
            // which is exactly what the client is measuring.
            let _ = connection.send_datagram(payload);
        }
    };

    let stream = async {
        let Ok((mut send, mut recv)) = connection.accept_bi().await else {
            return Ended::ClientClosed;
        };
        let mut bucket =
            ByteBucket::new(limits.bytes_per_second, limits.burst_bytes, Instant::now());
        let mut buf = vec![0u8; CHUNK_BYTES];
        loop {
            let n = match recv.read(&mut buf).await {
                Ok(Some(n)) => n,
                // Finished or reset: the measurement is over; the datagrams may go on.
                Ok(None) | Err(_) => {
                    let _ = send.finish().await;
                    return std::future::pending().await;
                }
            };
            tokio::time::sleep(bucket.take(n as u64, Instant::now())).await;
            if send.write_all(&buf[..n]).await.is_err() {
                return Ended::Error;
            }
        }
    };

    tokio::select! {
        ended = datagrams => ended,
        ended = stream => ended,
        _ = connection.closed() => Ended::ClientClosed,
        () = tokio::time::sleep(limits.probe_max) => Ended::Capped,
    }
}
