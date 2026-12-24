//! Which kernel switches an exit sets, and to what (07 §7.5, the owner's dual-stack decision of
//! 2026-12-24). Pure: the probes are passed in. Every value set is recorded with the value it
//! replaced, and restored exactly.
//!
//! IPv4 forwards per device. IPv6 uses the per-device `force_forwarding` where the kernel has it;
//! otherwise the host-wide `all.forwarding`, with the uplink's `accept_ra` raised from 1 to 2
//! first so that router advertisements keep configuring the operator's own v6. A host with no
//! IPv6 at all refuses to start an exit that has a v6 prefix.

use citadel_vpn::ExitRules;

use crate::egress::{EgressError, Family};

/// One kernel switch.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Sysctl {
    /// `net.<family>.conf.<device>.forwarding`.
    Forwarding { family: Family, device: String },
    /// `net.ipv6.conf.all.forwarding`: host-wide.
    AllForwardingV6,
    /// `net.ipv6.conf.<device>.force_forwarding` (kernels from 6.17).
    ForceForwardingV6 { device: String },
    /// `net.ipv6.conf.<device>.accept_ra`: 0, 1, or 2 (accept even while forwarding).
    AcceptRa { device: String },
}

/// What the kernel offers for IPv6, read before anything is changed.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct V6Probe {
    /// The host has IPv6 at all (`/proc/sys/net/ipv6` exists).
    pub available: bool,
    /// The per-device `force_forwarding` exists.
    pub force_forwarding: bool,
}

/// The value a switch must have, given the value it has now; `None` leaves it alone.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Want {
    Exactly(i64),
    /// accept_ra: 1 becomes 2; 0 (the operator does not take advertisements) and 2 stay.
    AcceptRaWhileForwarding,
}

impl Want {
    pub fn target(self, current: i64) -> Option<i64> {
        match self {
            Want::Exactly(v) => (current != v).then_some(v),
            Want::AcceptRaWhileForwarding => (current == 1).then_some(2),
        }
    }

    /// Whether `current` still satisfies this want (the watch tick's check).
    pub fn holds(self, current: i64) -> bool {
        match self {
            Want::Exactly(v) => current == v,
            Want::AcceptRaWhileForwarding => current != 1,
        }
    }
}

/// The switches, in the order they are set (and undone in reverse).
pub fn forwarding_plan(
    rules: &ExitRules,
    tun: &str,
    uplink: &str,
    v6: V6Probe,
) -> Result<Vec<(Sysctl, Want)>, EgressError> {
    let mut plan = Vec::with_capacity(4);
    if rules.v4_pool.is_some() {
        for device in [tun, uplink] {
            let device = device.to_string();
            plan.push((
                Sysctl::Forwarding {
                    family: Family::V4,
                    device,
                },
                Want::Exactly(1),
            ));
        }
    }
    if rules.v6_prefix.is_some() {
        match v6 {
            V6Probe {
                available: false, ..
            } => return Err(EgressError::V6NotForwarded),
            V6Probe {
                force_forwarding: true,
                ..
            } => {
                for device in [tun, uplink] {
                    let device = device.to_string();
                    plan.push((Sysctl::ForceForwardingV6 { device }, Want::Exactly(1)));
                }
            }
            V6Probe {
                force_forwarding: false,
                ..
            } => {
                let device = uplink.to_string();
                plan.push((Sysctl::AcceptRa { device }, Want::AcceptRaWhileForwarding));
                plan.push((Sysctl::AllForwardingV6, Want::Exactly(1)));
            }
        }
    }
    Ok(plan)
}
