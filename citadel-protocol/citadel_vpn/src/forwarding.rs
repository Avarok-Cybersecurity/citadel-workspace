//! Which kernel switches a running exit sets, and which it only requires (07 §7.5, 18-ipv6.md).
//! Pure: what the kernel says is passed in.
//!
//! The running exit never writes a host-wide switch. IPv4 forwards per device. IPv6 forwards per
//! device where the kernel has `force_forwarding`; otherwise the host-wide `all.forwarding` must
//! already be 1, turned on (and recorded) by set-up, which also installs
//! `citadel_vpn::ruleset::v6_forward_only_tunnel`. Without either, an exit with a v6 prefix
//! refuses to start.

use serde::{Deserialize, Serialize};

use crate::plan::ExitRules;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Family {
    V4,
    V6,
}

/// One kernel switch.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Sysctl {
    /// `net.<family>.conf.<device>.forwarding`.
    Forwarding { family: Family, device: String },
    /// `net.ipv6.conf.<device>.force_forwarding` (kernels from 6.17).
    ForceForwardingV6 { device: String },
    /// `net.ipv6.conf.all.forwarding`: host-wide, so read and required, never written here.
    AllForwardingV6,
    /// `net.ipv4.conf.all.forwarding`: host-wide. Whoever writes it resets every device's own.
    AllForwardingV4,
    /// `net.ipv4.conf.<device>.rp_filter`: 1 drops an answer whose sender the main table reaches
    /// by another device, as it does while the machine's own full tunnel is up; 2 lets it in.
    ReversePathV4 { device: String },
    /// `net.ipv4.conf.all.rp_filter`: the larger of it and the device's own is in force.
    AllReversePathV4,
}

impl Sysctl {
    /// Whether a running exit may write it.
    pub fn per_device(&self) -> bool {
        !matches!(
            self,
            Sysctl::AllForwardingV6 | Sysctl::AllForwardingV4 | Sysctl::AllReversePathV4
        )
    }

    /// The host-wide switch whose writing sets this one too.
    pub fn host_wide(&self) -> Option<Sysctl> {
        match self {
            Sysctl::Forwarding {
                family: Family::V4, ..
            } => Some(Sysctl::AllForwardingV4),
            Sysctl::Forwarding {
                family: Family::V6, ..
            } => Some(Sysctl::AllForwardingV6),
            _ => None,
        }
    }
}

/// A switch and the value an exit needs it at.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Switch {
    pub sysctl: Sysctl,
    pub value: i64,
}

/// A switch as an exit found it, kept for putting it back.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Switched {
    pub switch: Switch,
    pub before: i64,
    /// Its host-wide switch, where it has one.
    pub host_before: Option<i64>,
}

impl Switched {
    /// The value to put back, when it reads `now` and its host-wide switch `host_now`. `None`
    /// where somebody has written either since: the value is theirs.
    pub fn put_back(&self, now: i64, host_now: Option<i64>) -> Option<i64> {
        (now == self.switch.value && host_now == self.host_before).then_some(self.before)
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
/// the ones it only requires to be 1.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ForwardingPlan {
    pub set: Vec<Switch>,
    pub require: Vec<Sysctl>,
}

/// An exit with a v6 prefix on a host that will not forward v6 for its devices.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct V6NotForwarded;

/// `strict_reverse_path`: whether answers arriving at the uplink are held to the main table.
pub fn forwarding_plan(
    rules: &ExitRules,
    tun: &str,
    uplink: &str,
    v6: V6Probe,
    strict_reverse_path: bool,
) -> Result<ForwardingPlan, V6NotForwarded> {
    let mut plan = ForwardingPlan::default();
    let devices = || [tun, uplink].map(str::to_string);
    if rules.v4_pool.is_some() {
        plan.set.extend(devices().map(|device| Switch {
            sysctl: Sysctl::Forwarding {
                family: Family::V4,
                device,
            },
            value: 1,
        }));
        if strict_reverse_path {
            plan.set.push(Switch {
                sysctl: Sysctl::ReversePathV4 {
                    device: uplink.to_string(),
                },
                value: 2,
            });
        }
    }
    if rules.v6_prefix.is_some() {
        if v6.force_forwarding {
            plan.set.extend(devices().map(|device| Switch {
                sysctl: Sysctl::ForceForwardingV6 { device },
                value: 1,
            }));
        } else if v6.all_forwarding {
            plan.require.push(Sysctl::AllForwardingV6);
        } else {
            return Err(V6NotForwarded);
        }
    }
    Ok(plan)
}
