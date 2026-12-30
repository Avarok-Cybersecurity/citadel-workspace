//! How patient a node is with a direct route ([`DirectProbe`](super::direct_probe::DirectProbe)).

use std::time::Duration;

/// When a direct route is trusted, and when it stops being. There is no `Default`: the node's
/// configuration chooses (see [`DirectPathPolicy::CONSERVATIVE`] for the values the SDK uses
/// where a browser node is built without one).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DirectPathPolicy {
    /// How often a probe goes out over the direct route, before and after promotion.
    pub probe_interval: Duration,
    /// A candidate with no probe answered within this long is abandoned; a promoted route whose
    /// last answered probe is this old is demoted.
    pub probe_timeout: Duration,
    /// A promoted route whose oldest unacknowledged message is this old is demoted.
    pub ack_timeout: Duration,
}

impl DirectPathPolicy {
    /// Probe every 2 s; give up on (or demote) a route after 10 s without an answered probe, or
    /// with a message unacknowledged for 10 s. Five missed probes before a demotion keeps a
    /// briefly stalled mobile link from flapping, and no message waits more than about 10 s for
    /// its re-send over the relay.
    pub const CONSERVATIVE: Self = Self {
        probe_interval: Duration::from_secs(2),
        probe_timeout: Duration::from_secs(10),
        ack_timeout: Duration::from_secs(10),
    };

    /// A policy, refused when a timeout is zero or a probe could not be answered before its
    /// route timed out (`probe_interval` must be below `probe_timeout`).
    pub fn new(
        probe_interval: Duration,
        probe_timeout: Duration,
        ack_timeout: Duration,
    ) -> Result<Self, String> {
        if probe_interval.is_zero() || probe_timeout.is_zero() || ack_timeout.is_zero() {
            return Err("every direct-path threshold must be above zero".into());
        }
        if probe_interval >= probe_timeout.min(ack_timeout) {
            return Err(format!(
                "the probe interval ({probe_interval:?}) must be below the probe timeout ({probe_timeout:?}) and the ack timeout ({ack_timeout:?})"
            ));
        }
        Ok(Self {
            probe_interval,
            probe_timeout,
            ack_timeout,
        })
    }
}

#[cfg(not(target_family = "wasm"))]
impl DirectPathPolicy {
    /// The policy as a native direct path's QUIC liveness: a keep-alive every probe interval
    /// (each one answered by the peer's ack), and the connection given up, so the route demoted,
    /// once nothing has come back for the shorter of the two timeouts.
    pub fn liveness(&self) -> Result<citadel_wire::quic::PathLiveness, anyhow::Error> {
        citadel_wire::quic::PathLiveness::new(
            self.probe_interval,
            self.probe_timeout.min(self.ack_timeout),
        )
    }
}

/// The direct-path policy every production node is built with: the agent (desktop and in-page),
/// the native workspace server and the hosted tenant server. The conservative values, named for
/// the role so production code states which policy it runs.
pub const PRODUCTION_DIRECT_PATH_POLICY: DirectPathPolicy = DirectPathPolicy::CONSERVATIVE;
