//! The one VPN rule of both forwarders, with its limits (docs/plans/vpn/08-relay-and-paths.md
//! §8.1, §8.4): a VPN-tagged frame goes on only while VPN relay is on and within the VPN relay
//! limits, in all and for its sender; anything else goes on untouched and uncounted. Every drop is
//! counted by its reason, which is what a relay reports.

use std::time::Duration;

use super::meter::{Counted, Meter};
use super::tag::forwards;
use crate::proto::volunteer::VpnRelayLimits;

/// Why a VPN-tagged frame was not forwarded.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum VpnDrop {
    /// VPN relay is off on this node.
    RelayOff,
    /// Its sender is over the per-peer VPN limit.
    OverMember,
    /// This node is over its VPN limit in all.
    OverTotal,
}

/// Drops so far, by reason.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct VpnDrops {
    pub relay_off: u64,
    pub over_member: u64,
    pub over_total: u64,
}

#[derive(Debug)]
pub struct VpnRelayGate {
    limits: VpnRelayLimits,
    meter: Meter,
    drops: VpnDrops,
}

impl VpnRelayGate {
    pub fn new(limits: VpnRelayLimits, now: Duration) -> Self {
        Self {
            limits,
            meter: Meter::new(limits.bandwidth_kbps, now),
            drops: VpnDrops::default(),
        }
    }

    /// New limits; the meter starts again only if they differ.
    pub fn set_limits(&mut self, limits: VpnRelayLimits, now: Duration) {
        if limits != self.limits {
            self.limits = limits;
            self.meter = Meter::new(limits.bandwidth_kbps, now);
        }
    }

    /// Whether a frame of `len` bytes from `sender` goes on, `vpn_relay` being this node's switch.
    pub fn admit(
        &mut self,
        tagged_vpn: bool,
        vpn_relay: bool,
        sender: u64,
        len: usize,
        now: Duration,
    ) -> Result<(), VpnDrop> {
        if !tagged_vpn {
            return Ok(());
        }
        // Off is decided before the meter, so a dropped frame never spends the limits.
        let drop = match forwards(true, vpn_relay) {
            false => VpnDrop::RelayOff,
            true => match self.meter.count(sender, len, now) {
                Counted::Pass => return Ok(()),
                Counted::OverMember => VpnDrop::OverMember,
                Counted::OverTotal => VpnDrop::OverTotal,
            },
        };
        let count = match drop {
            VpnDrop::RelayOff => &mut self.drops.relay_off,
            VpnDrop::OverMember => &mut self.drops.over_member,
            VpnDrop::OverTotal => &mut self.drops.over_total,
        };
        *count += 1;
        Err(drop)
    }

    pub fn drops(&self) -> VpnDrops {
        self.drops
    }

    /// VPN bytes forwarded for `sender`.
    pub fn sender_bytes(&self, sender: u64) -> u64 {
        self.meter.member_bytes(sender)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proto::volunteer::{Bound, ResourceLimit};

    const T: Duration = Duration::from_secs(5);

    fn limited(total: u32, per_peer: u32) -> VpnRelayGate {
        let limits = VpnRelayLimits {
            bandwidth_kbps: ResourceLimit {
                total: Bound::AtMost(total),
                per_peer: Bound::AtMost(per_peer),
            },
        };
        VpnRelayGate::new(limits, T)
    }

    #[test]
    fn untagged_frames_pass_uncounted_whatever_the_switch() {
        let mut g = limited(8, 8);
        for _ in 0..100 {
            assert_eq!(g.admit(false, false, 1, 1500, T), Ok(()));
        }
        assert_eq!((g.drops(), g.sender_bytes(1)), (VpnDrops::default(), 0));
    }

    #[test]
    fn vpn_frames_are_dropped_by_reason() {
        // 8 kbit/s = 1000 bytes a second, per peer; 16 in all.
        let mut g = limited(16, 8);
        assert_eq!(g.admit(true, false, 1, 10, T), Err(VpnDrop::RelayOff));
        assert_eq!(g.admit(true, true, 1, 1000, T), Ok(()));
        assert_eq!(g.admit(true, true, 1, 1, T), Err(VpnDrop::OverMember));
        assert_eq!(g.admit(true, true, 2, 1000, T), Ok(()));
        assert_eq!(g.admit(true, true, 3, 1, T), Err(VpnDrop::OverTotal));
        let drops = VpnDrops {
            relay_off: 1,
            over_member: 1,
            over_total: 1,
        };
        assert_eq!(g.drops(), drops);
        assert_eq!(g.sender_bytes(1), 1000);
    }

    #[test]
    fn unlimited_is_the_default_and_never_drops_a_vpn_frame_while_on() {
        let mut g = VpnRelayGate::new(VpnRelayLimits::UNLIMITED, T);
        for _ in 0..10_000 {
            assert_eq!(g.admit(true, true, 1, 1500, T), Ok(()));
        }
        assert_eq!(g.drops(), VpnDrops::default());
    }
}
