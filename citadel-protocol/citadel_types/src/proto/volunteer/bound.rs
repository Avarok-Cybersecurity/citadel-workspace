//! A limit that may be unlimited (docs/plans/vpn/08-relay-and-paths.md §8.4). Explicit: absence
//! never means unlimited, and an `AtMost` limit is at least one, as every relay limit is.

use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use ts_rs::TS;

use super::limits::ResourceLimit;

/// One limit: a number, or the explicit choice of no limit.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum Bound<T> {
    Unlimited,
    AtMost(T),
}

impl Bound<u32> {
    /// Whether `used` is within this bound.
    pub const fn admits(self, used: u64) -> bool {
        match self {
            Bound::Unlimited => true,
            Bound::AtMost(most) => used <= most as u64,
        }
    }

    /// Whether `self` is no looser than `other`: a per-peer bound must not exceed its total.
    pub const fn within(self, other: Bound<u32>) -> bool {
        match (self, other) {
            (_, Bound::Unlimited) => true,
            (Bound::Unlimited, Bound::AtMost(_)) => false,
            (Bound::AtMost(a), Bound::AtMost(b)) => a <= b,
        }
    }
}

/// The VPN class's pair of bandwidth limits, beside the ordinary pair: in all (per workspace) and
/// for any one peer (per user). Kilobits a second, both directions together.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnRelayLimits {
    pub bandwidth_kbps: ResourceLimit<Bound<u32>>,
}

/// Why [`VpnRelayLimits::check`] refused a pair.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum VpnRelayLimitsError {
    /// An `AtMost(0)`: zero is "off", which is the VPN relay switch's job, not a limit's.
    Zero,
    PeerAboveTotal,
}

/// The owner's default (decision 8's limits): [`VpnRelayLimits::UNLIMITED`]. Only where a record
/// predates the field: every config built in code names its limits.
impl Default for VpnRelayLimits {
    fn default() -> Self {
        Self::UNLIMITED
    }
}

impl VpnRelayLimits {
    /// The owner's default: unlimited in all and for any one peer.
    pub const UNLIMITED: Self = Self {
        bandwidth_kbps: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
    };

    pub fn check(&self) -> Result<(), VpnRelayLimitsError> {
        let ResourceLimit { total, per_peer } = self.bandwidth_kbps;
        if matches!(total, Bound::AtMost(0)) || matches!(per_peer, Bound::AtMost(0)) {
            return Err(VpnRelayLimitsError::Zero);
        }
        match per_peer.within(total) {
            true => Ok(()),
            false => Err(VpnRelayLimitsError::PeerAboveTotal),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(total: Bound<u32>, per_peer: Bound<u32>) -> VpnRelayLimits {
        VpnRelayLimits {
            bandwidth_kbps: ResourceLimit { total, per_peer },
        }
    }

    #[test]
    fn unlimited_admits_anything_and_is_the_default() {
        assert!(Bound::Unlimited.admits(u64::MAX));
        assert!(Bound::AtMost(10).admits(10));
        assert!(!Bound::AtMost(10).admits(11));
        assert_eq!(VpnRelayLimits::UNLIMITED.check(), Ok(()));
    }

    #[test]
    fn a_peer_never_gets_more_than_the_total() {
        use Bound::*;
        assert_eq!(pair(AtMost(5), AtMost(5)).check(), Ok(()));
        assert_eq!(pair(Unlimited, AtMost(5)).check(), Ok(()));
        assert_eq!(
            pair(AtMost(5), Unlimited).check(),
            Err(VpnRelayLimitsError::PeerAboveTotal)
        );
        assert_eq!(
            pair(AtMost(5), AtMost(6)).check(),
            Err(VpnRelayLimitsError::PeerAboveTotal)
        );
        assert_eq!(
            pair(AtMost(0), Unlimited).check(),
            Err(VpnRelayLimitsError::Zero)
        );
    }
}
