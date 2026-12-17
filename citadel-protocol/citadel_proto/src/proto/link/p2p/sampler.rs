//! Reads a P2P route's own QUIC counters into its path cell's estimate (P1 measurement): round
//! trip, packets sent and lost, bytes sent and the congestion window, every [`SAMPLE_EVERY`].
//! Reading local counters sends nothing, so the measurement costs no traffic. Stops when the
//! connection closes or the cell has moved to another route.

use std::time::Duration;

use citadel_types::proto::LinkSample;
use citadel_wire::exports::Connection;

use crate::proto::peer::p2p_path::P2pPathCell;

/// How often a route's counters are read.
pub(crate) const SAMPLE_EVERY: Duration = Duration::from_secs(2);

/// Samples `conn`, the route `cell` has just attached, until either ends.
pub(crate) fn spawn(cell: P2pPathCell, conn: Connection) {
    let epoch = cell.route_epoch();
    spawn!(async move {
        loop {
            citadel_io::time::sleep(SAMPLE_EVERY).await;
            if conn.close_reason().is_some() {
                return;
            }
            let stats = conn.stats();
            let read = |at| LinkSample {
                at,
                rtt: Some(stats.path.rtt),
                sent_packets: stats.path.sent_packets,
                lost_packets: stats.path.lost_packets,
                sent_bytes: stats.udp_tx.bytes,
                cwnd_bytes: Some(stats.path.cwnd),
            };
            if !cell.observe_link(epoch, read) {
                return;
            }
        }
    });
}
