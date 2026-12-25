//! What this agent's VPN support is, the greeting's `vpn` field, and whether a kill-switch hold
//! blocks the internet now: decided from where the device would come from and what the
//! privileged helper answered. Pure; the probe is the caller's.

use citadel_internal_service_types::vpn::VpnStuck;
use citadel_internal_service_types::VpnSupport;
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
    };
    match device {
        DeviceSource::None => unheld(VpnSupport::NoDevice),
        DeviceSource::Helper => match helper() {
            HelperStatus::Missing => unheld(VpnSupport::NeedsHelper),
            HelperStatus::NeedsUpdate { helper, agent } => {
                unheld(VpnSupport::HelperOutdated { helper, agent })
            }
            HelperStatus::Busy if ours_holds => unheld(VpnSupport::Ready),
            // Another agent on this machine holds it, and the helper serves one at a time.
            // @human-review: no page variant says "another Citadel agent is using VPN".
            HelperStatus::Busy => unheld(VpnSupport::NeedsHelper),
            HelperStatus::RecoveryFailed { at } => {
                unheld(VpnSupport::HelperRecoveryFailed { at: stuck(at) })
            }
            HelperStatus::Ready { hold_left_secs } => Reading {
                support: VpnSupport::Ready,
                held: hold_left_secs.is_some(),
            },
        },
    }
}

/// Where the page sends the person: the device, the journal and a system tool that would not
/// start are the system's settings. Only `Rules` says the internet may still be blocked.
fn stuck(at: Stuck) -> VpnStuck {
    match at {
        Stuck::Device | Stuck::Journal | Stuck::Tool => VpnStuck::Settings,
        Stuck::Route => VpnStuck::Route,
        Stuck::Dns => VpnStuck::Dns,
        Stuck::Rules => VpnStuck::Rules,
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

#[cfg(test)]
#[path = "support_tests.rs"]
mod tests;
