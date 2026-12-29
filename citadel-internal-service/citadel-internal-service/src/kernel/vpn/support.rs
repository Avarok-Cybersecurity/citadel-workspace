//! What this agent's VPN support is, the greeting's `vpn` field, and whether a kill-switch hold
//! blocks the internet now: decided from where the device would come from and what the
//! privileged helper answered. Pure; the probe is the caller's.

use citadel_internal_service_types::vpn::{VpnFailureReason, VpnStuck};
use citadel_internal_service_types::VpnSupport;
use citadel_vpn_helper_client::wire::Ended;
use citadel_vpn_helper_client::{HelperStatus, Stuck};

/// Where this build would get its packet device from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DeviceSource {
    /// An in-page agent: none.
    None,
    /// The privileged helper opens it (06 §6.1).
    Helper,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Reading {
    pub(crate) support: VpnSupport,
    /// A hold left by a tunnel that ended keeps the internet blocked (`VpnState::Blocked`).
    pub(crate) held: bool,
    /// What the helper ended last, while no agent has said that it knows.
    pub(crate) ended: Option<Ended>,
    /// An administrator's approval is all that is missing.
    pub(crate) approval_helps: bool,
    /// Why this system cannot run a tunnel, whatever the helper says.
    pub(crate) unfit: Option<VpnFailureReason>,
}

/// `helper` is asked only when the device would come from it. `ours_holds`: this agent's own
/// tunnel is the connection holding the helper, so a `Busy` helper is ready for it.
pub(crate) fn read(
    device: DeviceSource,
    ours_holds: bool,
    helper: impl FnOnce() -> HelperStatus,
) -> Reading {
    let unheld = |support| Reading {
        support,
        held: false,
        ended: None,
        approval_helps: false,
        unfit: None,
    };
    match device {
        DeviceSource::None => unheld(VpnSupport::NoDevice),
        DeviceSource::Helper => match helper() {
            HelperStatus::Missing => unheld(VpnSupport::NeedsHelper),
            HelperStatus::NotAuthorised => Reading {
                approval_helps: true,
                ..unheld(VpnSupport::NeedsHelper)
            },
            HelperStatus::NotTheAgent => unheld(VpnSupport::NeedsPackage),
            HelperStatus::NeedsUpdate { helper, agent } => {
                unheld(VpnSupport::HelperOutdated { helper, agent })
            }
            HelperStatus::Busy if ours_holds => unheld(VpnSupport::Ready),
            HelperStatus::Busy => unheld(VpnSupport::HelperInUse),
            HelperStatus::RecoveryFailed { at } => {
                unheld(VpnSupport::HelperRecoveryFailed { at: stuck(at) })
            }
            HelperStatus::Ready { blocking, ended } => Reading {
                held: blocking,
                ended,
                ..unheld(VpnSupport::Ready)
            },
        },
    }
}

/// Each thing the helper names has its own sentence on the page; only `Rules` says the internet
/// may still be blocked.
fn stuck(at: Stuck) -> VpnStuck {
    match at {
        Stuck::Device => VpnStuck::Device,
        Stuck::Route => VpnStuck::Route,
        Stuck::Dns => VpnStuck::Dns,
        Stuck::Rules => VpnStuck::Rules,
        Stuck::Journal => VpnStuck::Journal,
        Stuck::Tool => VpnStuck::Tool,
    }
}

/// This build's device source.
pub(crate) const fn this_build() -> DeviceSource {
    if cfg!(target_family = "wasm") {
        DeviceSource::None
    } else {
        DeviceSource::Helper
    }
}

/// Why `support` cannot turn VPN on, if it cannot.
pub(crate) fn cannot_enable(support: VpnSupport) -> Option<VpnFailureReason> {
    match support {
        VpnSupport::Ready => None,
        VpnSupport::NoDevice => Some(VpnFailureReason::NoDevice),
        VpnSupport::NeedsHelper | VpnSupport::HelperOutdated { .. } => {
            Some(VpnFailureReason::NeedsHelper)
        }
        VpnSupport::NeedsPackage => Some(VpnFailureReason::NeedsPackage),
        VpnSupport::HelperInUse => Some(VpnFailureReason::HelperInUse),
        VpnSupport::HelperRecoveryFailed { at } => {
            Some(VpnFailureReason::HelperRecoveryFailed { at })
        }
    }
}

#[cfg(test)]
#[path = "support_tests.rs"]
mod tests;
