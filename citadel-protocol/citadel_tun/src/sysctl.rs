//! Which kernel switches a running exit sets, and which it only requires (07 §7.5, 18-ipv6.md).
//! Pure: the probes are passed in. Every value set is recorded with the value it replaced, and
//! restored exactly.
//!
//! The running exit never writes a host-wide switch. IPv4 forwards per device. IPv6 forwards per
//! device where the kernel has `force_forwarding`; otherwise the host-wide `all.forwarding` must
//! already be 1, turned on (and recorded) by set-up, which also installs
//! `citadel_vpn::ruleset::v6_forward_only_tunnel`. Without either, an exit with a v6 prefix
//! refuses to start.

use citadel_vpn::ExitRules;

use crate::egress::{EgressError, Family};

/// One kernel switch.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Sysctl {
    /// `net.<family>.conf.<device>.forwarding`.
    Forwarding { family: Family, device: String },
    /// `net.ipv6.conf.<device>.force_forwarding` (kernels from 6.17).
    ForceForwardingV6 { device: String },
    /// `net.ipv6.conf.all.forwarding`: host-wide, so read and required, never written here.
    AllForwardingV6,
}

impl Sysctl {
    /// Whether a running exit may write it.
    pub fn per_device(&self) -> bool {
        !matches!(self, Sysctl::AllForwardingV6)
    }
}

/// What the kernel offers for IPv6, read before anything is changed.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct V6Probe {
    /// The per-device `force_forwarding` exists.
    pub force_forwarding: bool,
    /// `all.forwarding` reads 1 (false also on a host without IPv6).
    pub all_forwarding: bool,
}

/// The switches an exit's egress depends on: the ones it sets, in order (undone in reverse), and
/// the ones it only requires.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ForwardingPlan {
    pub set: Vec<Sysctl>,
    pub require: Vec<Sysctl>,
}

impl ForwardingPlan {
    /// Everything that must read 1 while the exit runs (the watch tick's list).
    pub fn all(&self) -> impl Iterator<Item = &Sysctl> {
        self.set.iter().chain(&self.require)
    }
}

pub fn forwarding_plan(
    rules: &ExitRules,
    tun: &str,
    uplink: &str,
    v6: V6Probe,
) -> Result<ForwardingPlan, EgressError> {
    let mut plan = ForwardingPlan::default();
    if rules.v4_pool.is_some() {
        for device in [tun, uplink] {
            let device = device.to_string();
            plan.set.push(Sysctl::Forwarding {
                family: Family::V4,
                device,
            });
        }
    }
    if rules.v6_prefix.is_some() {
        match v6 {
            V6Probe {
                force_forwarding: true,
                ..
            } => {
                for device in [tun, uplink] {
                    let device = device.to_string();
                    plan.set.push(Sysctl::ForceForwardingV6 { device });
                }
            }
            V6Probe {
                all_forwarding: true,
                ..
            } => plan.require.push(Sysctl::AllForwardingV6),
            _ => return Err(EgressError::V6NotForwarded),
        }
    }
    Ok(plan)
}
