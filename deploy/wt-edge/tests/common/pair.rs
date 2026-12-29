//! Pairing tokens minted as the Worker mints them, and the datagram exchanges the pair tests make.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use citadel_wt_edge::pair_token::{key, sign, VERSION};

use super::{EDGE_ID, SECRET};

pub const RATE: u32 = 10_000_000;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// A token for side `side` (0 or 1) of pair `pair` on relay `relay` under `secret`, expiring
/// `expires_in` seconds from now (negative: already expired), limited to `rate` bytes a second.
pub fn mint(secret: &str, relay: &str, pair: u8, side: u8, expires_in: i64, rate: u32) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    let mut body = vec![VERSION];
    body.extend_from_slice(&[pair; 16]);
    body.push(side);
    body.extend_from_slice(&((now + expires_in) as u64).to_be_bytes());
    body.extend_from_slice(&[0xab; 12]);
    body.extend_from_slice(&rate.to_be_bytes());
    let tag = sign(&key(secret), relay, &body);
    body.extend_from_slice(&tag);
    hex(&body)
}

/// This relay's path for side `side` of pair `pair`, fresh and generously rated.
pub fn path(pair: u8, side: u8) -> String {
    format!("/p/{}", mint(SECRET, EDGE_ID, pair, side, 60, RATE))
}

/// A payload of `size` bytes that says `n`.
pub fn numbered(n: u8, size: usize) -> Vec<u8> {
    let mut p = vec![n; size];
    p[0] = n;
    p
}

/// The next datagram `conn` receives within `wait`, if any.
pub async fn next(conn: &wtransport::Connection, wait: Duration) -> Option<Vec<u8>> {
    match tokio::time::timeout(wait, conn.receive_datagram()).await {
        Ok(Ok(d)) => Some(d.payload().to_vec()),
        _ => None,
    }
}

/// Sends `payload` from `from` until `to` receives it: the partner's seat may take a moment.
pub async fn delivered(from: &wtransport::Connection, to: &wtransport::Connection, payload: &[u8]) {
    for _ in 0..50 {
        from.send_datagram(payload).unwrap();
        if let Some(got) = next(to, Duration::from_millis(100)).await {
            assert_eq!(got, payload, "relayed as it came");
            return;
        }
    }
    panic!("a {}-byte datagram was never relayed", payload.len());
}

/// The close code a session ended with, waiting at most `wait`.
pub async fn close_code(conn: &wtransport::Connection, wait: Duration) -> Option<u64> {
    match tokio::time::timeout(wait, conn.closed()).await {
        Ok(wtransport::error::ConnectionError::ApplicationClosed(close)) => {
            Some(close.code().into_inner())
        }
        _ => None,
    }
}
