//! What this agent's VPN support is, the greeting's `vpn` field: decided from where the device
//! would come from and what the privileged helper answered. Pure; the probe is the caller's.

use citadel_internal_service_types::VpnSupport;
use citadel_vpn_helper_client::HelperStatus;

/// Where this build would get its packet device from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DeviceSource {
    /// An in-page agent: none.
    None,
    /// The privileged helper opens it (06 §6.1).
    Helper,
}

/// `helper` is asked only when the device would come from it.
pub(crate) fn support(device: DeviceSource, helper: impl FnOnce() -> HelperStatus) -> VpnSupport {
    match device {
        DeviceSource::None => VpnSupport::NoDevice,
        DeviceSource::Helper => match helper() {
            HelperStatus::Missing => VpnSupport::NeedsHelper,
            HelperStatus::NeedsUpdate { helper, agent } => {
                VpnSupport::HelperOutdated { helper, agent }
            }
            HelperStatus::Ready => VpnSupport::Ready,
        },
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
mod tests {
    use super::*;

    #[test]
    fn a_page_has_no_device_and_never_asks_the_helper() {
        let asked = std::cell::Cell::new(false);
        let answer = support(DeviceSource::None, || {
            asked.set(true);
            HelperStatus::Ready
        });
        assert_eq!(answer, VpnSupport::NoDevice);
        assert!(!asked.get());
    }

    #[test]
    fn the_helpers_answer_decides_a_native_agents_support() {
        let cases = [
            (HelperStatus::Missing, VpnSupport::NeedsHelper),
            (
                HelperStatus::NeedsUpdate {
                    helper: 1,
                    agent: 2,
                },
                VpnSupport::HelperOutdated {
                    helper: 1,
                    agent: 2,
                },
            ),
            (HelperStatus::Ready, VpnSupport::Ready),
        ];
        for (helper, expected) in cases {
            assert_eq!(support(DeviceSource::Helper, || helper), expected);
        }
    }
}
