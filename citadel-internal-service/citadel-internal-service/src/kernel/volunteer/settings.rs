//! The SDK's volunteer-relaying settings for an account's choice. Pure.

use std::time::Duration;

use citadel_internal_service_types::{PeerRelayConsent, VolunteerMode, VolunteerSettings};
use citadel_sdk::prelude::volunteer_relay::{
    NodeSettings, PeerRelayUse, RelayScope, VolunteerConfigError, VolunteerRelayConfig,
};
use citadel_sdk::prelude::{PathClass, PathClasses};

const IDLE: Duration = Duration::from_secs(60);
const REQUESTS_PER_MINUTE: u16 = 4;

/// What a volunteer forwards: control, messages and files, and calls only when asked (V4).
fn classes(help_with_calls: bool) -> PathClasses {
    let base = [PathClass::Control, PathClass::Msg, PathClass::File];
    match help_with_calls {
        true => PathClasses::of(&[base[0], base[1], base[2], PathClass::Media]),
        false => PathClasses::of(&base),
    }
}

/// The volunteer's config for `mode`: disabled unless the account turned it on. The limits are
/// checked against the core's bounds either way, so a choice saved while off cannot fail later,
/// when it is turned on.
pub(crate) fn volunteer_config(
    mode: VolunteerMode,
) -> Result<VolunteerRelayConfig, VolunteerConfigError> {
    let on = VolunteerRelayConfig::new(
        mode.limits,
        classes(mode.help_with_calls),
        RelayScope::SameWorkspace,
        IDLE,
        REQUESTS_PER_MINUTE,
    )?
    .with_vpn_relay(mode.vpn_relay)
    .with_vpn_limits(mode.vpn_limits)?;
    Ok(match mode.enabled {
        true => on,
        false => VolunteerRelayConfig::DISABLED,
    })
}

/// The session's settings for the account's choice. A pair whose TURN config is relay-only still
/// refuses PeerRelay in its own path offer, so no node-wide relay-only flag is needed here.
pub(crate) fn node_settings(
    settings: VolunteerSettings,
) -> Result<NodeSettings, VolunteerConfigError> {
    Ok(NodeSettings {
        volunteer: volunteer_config(settings.mode)?,
        use_policy: match settings.relay_use {
            PeerRelayConsent::Workspace => PeerRelayUse::Volunteers(RelayScope::SameWorkspace),
            PeerRelayConsent::Never => PeerRelayUse::Never,
        },
        relay_only: false,
    })
}

#[cfg(test)]
#[path = "settings_tests.rs"]
mod tests;
