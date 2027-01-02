//! How a pipeline ended. Each is final: the caller decides whether to start another.

use citadel_vpn::{CloseReason, Grant, Records, RefuseReason};
use std::io;

#[derive(Debug)]
pub enum Ended {
    /// The OS packet source ended: the device was closed.
    OsEnded,
    /// The connection's VPN datagrams ended: the connection is gone.
    CitadelEnded,
    /// The exit's egress ended.
    ServeEnded,
    /// The exit refused the `ask`.
    Refused(RefuseReason),
    /// The exit closed the tunnel.
    Closed(CloseReason),
    /// The exit granted something else (a new address or routes): plan again, then read again.
    GrantChanged(Grant),
    /// The exit's grant says it keeps more of this member than it chose and agreed to: not used.
    KeepsMore(Records),
    /// The exit left a changed wish unanswered.
    Silent,
    /// A packet does not fit the path's live budget in four fragments; the exit was told.
    PathTooNarrow {
        budget: usize,
        packet: usize,
    },
    /// The path to the exit may not carry VPN traffic (08 §8.3). Final for that path: not a
    /// lost connection, so not retried.
    PathRefused(citadel_types::proto::vpn::VpnPathRefusal),
    Io(io::Error),
}
