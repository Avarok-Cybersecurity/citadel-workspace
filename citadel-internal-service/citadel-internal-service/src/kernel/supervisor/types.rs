//! The vocabulary of the pure core: what goes in, what comes out. Plain data, no I/O.

use crate::kernel::reconnect::instance::Instance;
use citadel_internal_service_types::P2pPathReport;
use std::time::Duration;

pub type Cid = u64;

/// A point on the supervisor's clock, in milliseconds. The core never reads a clock: every
/// input carries the time it happened, so a test advances time by constructing it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Millis(pub u64);

impl Millis {
    pub fn after(self, wait: Duration) -> Millis {
        let wait = u64::try_from(wait.as_millis()).unwrap_or(u64::MAX);
        Millis(self.0.saturating_add(wait))
    }

    pub fn since(self, earlier: Millis) -> Duration {
        Duration::from_millis(self.0.saturating_sub(earlier.0))
    }
}

/// Where the account's server link stands, as `kernel/reconnect` reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkStatus {
    Up,
    Reconnecting,
    /// The session is over; the core goes quiet for good.
    Ended,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProbeOutcome {
    Ok {
        rtt: Duration,
    },
    /// The server did not answer in time: evidence the path is dead.
    Timeout,
    /// The probe could not be made; says nothing about the path.
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DialOutcome {
    Connected,
    Failed,
    /// Refused because an exchange with the peer is already under way (most often the peer's
    /// own dial, crossing ours). That exchange's `PeerUp` is the answer; it is not a failure.
    InProgress,
}

/// What a change of network says about reaching the server.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NetworkChange {
    /// A network went away, and nothing says another is there.
    Lost,
    /// There may be a network now: an address came, or the host says it is worth a try.
    MaybeBack,
}

impl NetworkChange {
    /// One change for two heard together.
    pub fn and(self, other: Self) -> Self {
        match (self, other) {
            (Self::Lost, Self::Lost) => Self::Lost,
            _ => Self::MaybeBack,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Input {
    Tick {
        now: Millis,
    },
    /// The set of interfaces or addresses changed.
    NetworkChanged {
        now: Millis,
        change: NetworkChange,
    },
    ServerProbe {
        now: Millis,
        outcome: ProbeOutcome,
    },
    ServerLink {
        now: Millis,
        state: LinkStatus,
    },
    /// `ForceReconnect` could not end the link; it is as it was.
    ForceFailed {
        now: Millis,
    },
    /// The connection `link` names ended (`None`: one the SDK did not name).
    PeerLost {
        now: Millis,
        peer: Cid,
        link: Option<Instance>,
    },
    /// The connection `link` names ended, and the agent is already dialling the peer again
    /// itself: this dial's `DialResult` follows, as one of the supervisor's own would.
    PeerRedialling {
        now: Millis,
        peer: Cid,
        link: Option<Instance>,
    },
    /// The user ended the connection on purpose: it is not to be redialled, and a window
    /// that had it open no longer asks for it.
    PeerReleased {
        now: Millis,
        peer: Cid,
    },
    PeerUp {
        now: Millis,
        peer: Cid,
        path: P2pPathReport,
        link: Option<Instance>,
    },
    /// A path command for the connection the core knew as `epoch` found no live connection.
    PeerNoLink {
        now: Millis,
        peer: Cid,
        epoch: u64,
    },
    /// Word that `peer` is there to be reached (it asked to connect or to register): a
    /// dial that was backing off is due now.
    PeerReachable {
        now: Millis,
        peer: Cid,
    },
    PeerPath {
        now: Millis,
        peer: Cid,
        path: P2pPathReport,
    },
    DialResult {
        now: Millis,
        peer: Cid,
        outcome: DialOutcome,
    },
    /// Messages still queued for `peer` in the account's ILM.
    Backlog {
        peer: Cid,
        pending: u32,
    },
    /// A window has `peer` open (a chat or a call) until `until`.
    Interest {
        peer: Cid,
        until: Millis,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Command {
    /// A fast liveness check of the server link.
    ProbeServer,
    /// Hand the link to `kernel/reconnect` now, instead of waiting out the keep-alive.
    ForceReconnect,
    /// If the server link is being healed, try now instead of at the next attempt's time.
    WakeHeal,
    /// QUIC endpoints rebind to the new local address.
    RebindTransports,
    DialPeer {
        peer: Cid,
    },
    /// Re-arm the SDK's path campaign for `peer`.
    UpgradePath {
        peer: Cid,
        restore_udp: bool,
        /// The connection it is for, as the core numbers them (`PeerNoLink`).
        epoch: u64,
    },
    Report(SupervisorEvent),
}

/// Why the supervisor started healing the server link. For logs; windows are told only that
/// it is healing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HealCause {
    /// The link dropped and `kernel/reconnect` is bringing it back.
    LinkLost,
    /// The server stopped answering probes.
    ProbesMissed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SupervisorEvent {
    Healing {
        cause: HealCause,
    },
    Healed,
    PeerDialing {
        peer_cid: Cid,
    },
    PeerRestored {
        peer_cid: Cid,
        path: P2pPathReport,
    },
    Degraded {
        peer_cid: Cid,
    },
    /// A peer still on the relay had its direct-route campaign re-armed: the `attempt`th since it
    /// went on the relay, the next one due in `next_in`.
    PathRetry {
        peer_cid: Cid,
        attempt: u32,
        next_in: Duration,
    },
    /// The network watch ended or would not open; the `attempt`th reopen is due in `next_in`.
    WatchRetry {
        attempt: u32,
        next_in: Duration,
    },
    /// The network watch is open again, on its `attempt`th reopen.
    WatchRestored {
        attempt: u32,
    },
}
