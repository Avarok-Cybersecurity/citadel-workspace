//! What a volunteer gives, resource by resource (VOLUNTEER-RELAY.md §1.4). Each resource has a
//! limit in all and a limit for any one peer, so no single peer can take what the volunteer
//! offered everyone. Network is the resource today; compute joins it as a sibling of `network`.
//!
//! Plain data: [`VolunteerLimits::check`] is the one place the bounds live, and
//! [`VolunteerRelayConfig::new`](super::VolunteerRelayConfig::new) refuses limits it fails.

use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use ts_rs::TS;

/// One resource's limits: what every peer together may use, and what any one peer may.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ResourceLimit<T> {
    pub total: T,
    pub per_peer: T,
}

/// What a volunteer gives of its connection. A tunnel's traffic counts against both peers it
/// serves, and against the total; a tunnel counts towards both peers' tunnels.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct NetworkLimits {
    /// Kilobits a second (1 kbit = 1000 bits), both directions together.
    pub bandwidth_kbps: ResourceLimit<u32>,
    pub tunnels: ResourceLimit<u16>,
}

/// Every resource a volunteer gives, each with its limits.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VolunteerLimits {
    pub network: NetworkLimits,
}

/// Why [`VolunteerLimits::check`] refused a set of limits.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum VolunteerLimitsError {
    TotalTunnelsOutOfRange(u16),
    PeerTunnelsOutOfRange { per_peer: u16, total: u16 },
    BandwidthOutOfRange(u32),
    PeerBandwidthOutOfRange { per_peer: u32, total: u32 },
}

impl std::fmt::Display for VolunteerLimitsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let (most_tunnels, most_kbps) = (
            VolunteerLimits::MAX_TUNNELS,
            VolunteerLimits::MAX_BANDWIDTH_KBPS,
        );
        match self {
            Self::TotalTunnelsOutOfRange(n) => {
                write!(f, "{n} tunnels in all is outside 1 to {most_tunnels}")
            }
            Self::PeerTunnelsOutOfRange { per_peer, total } => {
                write!(
                    f,
                    "{per_peer} tunnels a peer is outside 1 to the total of {total}"
                )
            }
            Self::BandwidthOutOfRange(kbps) => {
                write!(f, "{kbps} kbit/s in all is outside 1 to {most_kbps}")
            }
            Self::PeerBandwidthOutOfRange { per_peer, total } => {
                write!(
                    f,
                    "{per_peer} kbit/s a peer is outside 1 to the total of {total}"
                )
            }
        }
    }
}

const fn limit<T>(total: T, per_peer: T) -> ResourceLimit<T> {
    ResourceLimit { total, per_peer }
}

impl VolunteerLimits {
    pub const MAX_TUNNELS: u16 = 16;
    /// One gigabit a second: past any home or office uplink, and safe in the buckets' arithmetic.
    pub const MAX_BANDWIDTH_KBPS: u32 = 1_000_000;

    /// The owner's caps (decisions V12, 10): 5 Mbit/s and 4 tunnels in all, 2 Mbit/s for any one
    /// peer, which holds a single tunnel to the 2 Mbit/s it had, and no fewer tunnels than the
    /// total for any one peer.
    pub const DEFAULTS: Self = Self {
        network: NetworkLimits {
            bandwidth_kbps: limit(5_000, 2_000),
            tunnels: limit(4, 4),
        },
    };

    /// The most a volunteer may give: the bounds the limits are checked against.
    pub const MAXIMA: Self = Self {
        network: NetworkLimits {
            bandwidth_kbps: limit(Self::MAX_BANDWIDTH_KBPS, Self::MAX_BANDWIDTH_KBPS),
            tunnels: limit(Self::MAX_TUNNELS, Self::MAX_TUNNELS),
        },
    };

    /// Nothing at all: a volunteer that is off.
    pub const NONE: Self = Self {
        network: NetworkLimits {
            bandwidth_kbps: limit(0, 0),
            tunnels: limit(0, 0),
        },
    };

    /// Every limit at least one, at most its maximum, and no per-peer limit above its total.
    pub fn check(&self) -> Result<(), VolunteerLimitsError> {
        use VolunteerLimitsError::*;
        let NetworkLimits {
            bandwidth_kbps: bw,
            tunnels,
        } = self.network;
        if !(1..=Self::MAX_TUNNELS).contains(&tunnels.total) {
            return Err(TotalTunnelsOutOfRange(tunnels.total));
        }
        if !(1..=tunnels.total).contains(&tunnels.per_peer) {
            return Err(PeerTunnelsOutOfRange {
                per_peer: tunnels.per_peer,
                total: tunnels.total,
            });
        }
        if !(1..=Self::MAX_BANDWIDTH_KBPS).contains(&bw.total) {
            return Err(BandwidthOutOfRange(bw.total));
        }
        if !(1..=bw.total).contains(&bw.per_peer) {
            return Err(PeerBandwidthOutOfRange {
                per_peer: bw.per_peer,
                total: bw.total,
            });
        }
        Ok(())
    }
}
