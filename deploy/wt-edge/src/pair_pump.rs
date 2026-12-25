//! One datagram pair side (`/p/<token>`): every datagram its client sends goes, as it came, to
//! the session on the other side of its pair, and nowhere else. One in, at most one out, never
//! larger, never queued: the pump never waits on the partner. A datagram over the side's rate,
//! over the path's budget, too large for the partner, or with no partner is dropped and counted.
//! No WebSocket is opened, and the edge reads no byte of what it relays: it is the peers' own
//! ciphertext, sealed with keys the edge never holds.
//!
//! The decisions are pure (`pairs`); this is the I/O around them.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use wtransport::error::SendDatagramError;
use wtransport::Connection;

use crate::limits::ByteBucket;
use crate::pair_metrics::{Drop, PairMetrics, SideEnded};
use crate::pair_token::Claim;
use crate::pair_usage::PairUsage;
use crate::pairs::{seat, verdict, Close, PairLimits, Pairs, Seat, SideState, Verdict};
use crate::pump::Activity;

/// The largest datagram relayed between pair sides, end to end, whatever either session could
/// carry. Chromium and WebKit carry 1200 bytes and none of 1250 (deploy/turn/README.md,
/// "Datagrams"), whatever their `maxDatagramSize` says; a native peer that could send 1413 must
/// not, or a browser partner would silently lose it.
pub const PAIR_DATAGRAM_MAX: usize = 1200;
/// How often a side looks whether its partner is there, which is how soon `wait` starts counting.
const LOOK: Duration = Duration::from_secs(1);

/// The WebTransport close codes a pair side ends with, so a client can tell a replacement from a
/// failure.
pub mod close_code {
    pub const REPLACED: u32 = 0x5001;
    pub const ALONE: u32 = 0x5002;
    pub const IDLE: u32 = 0x5003;
    pub const LIFETIME: u32 = 0x5004;
}

/// What the other side's pump sends through, and marks as active when it does.
#[derive(Clone)]
pub struct Peer {
    connection: Connection,
    activity: Arc<Activity>,
}

/// Every pair side the edge holds.
pub type PairTable = Mutex<Pairs<Peer>>;

fn table(pairs: &PairTable) -> std::sync::MutexGuard<'_, Pairs<Peer>> {
    pairs.lock().expect("pair table poisoned by a panic")
}

/// Where a side's relayed and dropped datagrams are counted.
#[derive(Clone, Copy)]
pub struct PairCounters<'a> {
    pub metrics: &'a PairMetrics,
    pub usage: &'a PairUsage,
}

/// Seats `connection` as `claim`'s side and relays until it ends; says why.
pub async fn pair_side(
    connection: &Connection,
    id: u64,
    claim: Claim,
    pairs: &PairTable,
    limits: &PairLimits,
    bucket: ByteBucket,
    counters: PairCounters<'_>,
) -> SideEnded {
    let metrics = counters.metrics;
    let seat = seat(&claim);
    let activity = Arc::new(Activity::new());
    let me = Peer {
        connection: connection.clone(),
        activity: activity.clone(),
    };
    let displaced = table(pairs).attach(seat, id, me);
    match displaced {
        Ok(Some((_, old))) => old.connection.close(close_code::REPLACED.into(), b""),
        Ok(None) => {}
        // The pair pool admits no more sides than the table holds; full means it was misbuilt.
        Err(_) => return SideEnded::ClientClosed,
    }
    metrics.seated();
    let side = Side {
        seat,
        tag: claim.tag,
        activity: &activity,
    };
    let ended = relay(connection, &side, pairs, limits, bucket, counters).await;
    table(pairs).detach(seat, id);
    let code = match ended {
        SideEnded::Alone => Some(close_code::ALONE),
        SideEnded::Idle => Some(close_code::IDLE),
        SideEnded::Lifetime => Some(close_code::LIFETIME),
        SideEnded::ClientClosed | SideEnded::Replaced => None,
    };
    if let Some(code) = code {
        connection.close(code.into(), b"");
    }
    metrics.ended(ended);
    ended
}

/// What the relay loop knows of its own side.
struct Side<'a> {
    seat: Seat,
    tag: [u8; 12],
    activity: &'a Activity,
}

async fn relay(
    connection: &Connection,
    side: &Side<'_>,
    pairs: &PairTable,
    limits: &PairLimits,
    mut bucket: ByteBucket,
    counters: PairCounters<'_>,
) -> SideEnded {
    let (seat, activity) = (side.seat, side.activity);
    let seated_at = Instant::now();
    let mut alone_since = Some(seated_at);
    loop {
        let now = Instant::now();
        alone_since = match (table(pairs).partner(seat).is_some(), alone_since) {
            (true, _) => None,
            (false, None) => Some(now),
            (false, since) => since,
        };
        let state = SideState {
            seated_at,
            alone_since,
            last_datagram: now - activity.quiet_for().min(now - seated_at),
        };
        let look = match verdict(&state, limits, now) {
            Verdict::Continue(next) => next.min(LOOK),
            Verdict::Close(Close::Alone) => return SideEnded::Alone,
            Verdict::Close(Close::Idle) => return SideEnded::Idle,
            Verdict::Close(Close::Lifetime) => return SideEnded::Lifetime,
        };
        tokio::select! {
            datagram = connection.receive_datagram() => {
                let Ok(datagram) = datagram else {
                    return ended_by(connection).await;
                };
                let payload = datagram.payload();
                if let Err(why) = forward(&payload, seat, pairs, &mut bucket, activity) {
                    counters.metrics.dropped(why);
                } else {
                    counters.metrics.relayed(payload.len());
                    counters.usage.relayed(side.tag, payload.len());
                }
            }
            () = tokio::time::sleep(look) => {}
        }
    }
}

/// One datagram to the partner, or why not.
fn forward(
    payload: &[u8],
    seat: Seat,
    pairs: &PairTable,
    bucket: &mut ByteBucket,
    activity: &Activity,
) -> Result<(), Drop> {
    if payload.len() > PAIR_DATAGRAM_MAX {
        return Err(Drop::TooLarge);
    }
    if !bucket.try_take(payload.len() as u64, Instant::now()) {
        return Err(Drop::OverRate);
    }
    let partner = table(pairs).partner(seat).ok_or(Drop::NoPartner)?;
    match partner.connection.send_datagram(payload) {
        Ok(()) => {
            activity.touch();
            partner.activity.touch();
            Ok(())
        }
        Err(SendDatagramError::TooLarge) => Err(Drop::TooLargeForPartner),
        Err(_) => Err(Drop::NoPartner),
    }
}

/// A closed session was either replaced by a newer one on its seat, or closed by its client.
async fn ended_by(connection: &Connection) -> SideEnded {
    match connection.closed().await {
        wtransport::error::ConnectionError::LocallyClosed => SideEnded::Replaced,
        _ => SideEnded::ClientClosed,
    }
}
