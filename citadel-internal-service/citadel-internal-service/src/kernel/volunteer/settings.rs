//! The SDK's volunteer-relaying settings for an account's choice. Pure.

use std::time::Duration;

use citadel_internal_service_types::{
    PeerRelayConsent, VolunteerBandwidth, VolunteerMode, VolunteerSettings,
};
use citadel_sdk::prelude::volunteer_relay::{
    NodeSettings, PeerRelayUse, RelayScope, VolunteerRelayConfig,
};
use citadel_sdk::prelude::{PathClass, PathClasses};

/// No one tunnel may take more than this, so one pair cannot crowd out the rest.
const TUNNEL_KBPS: u32 = 2_000;
const MAX_TUNNELS: u16 = 4;
const IDLE: Duration = Duration::from_secs(60);
const REQUESTS_PER_MINUTE: u16 = 4;

fn total_kbps(bandwidth: VolunteerBandwidth) -> u32 {
    match bandwidth {
        VolunteerBandwidth::Mbit1 => 1_000,
        VolunteerBandwidth::Mbit5 => 5_000,
        VolunteerBandwidth::Mbit20 => 20_000,
    }
}

/// What a volunteer forwards: control, messages and files, and calls only when asked (V4).
fn classes(help_with_calls: bool) -> PathClasses {
    let base = [PathClass::Control, PathClass::Msg, PathClass::File];
    match help_with_calls {
        true => PathClasses::of(&[base[0], base[1], base[2], PathClass::Media]),
        false => PathClasses::of(&base),
    }
}

/// The volunteer's caps for `mode`; disabled unless the account turned it on.
pub(crate) fn volunteer_config(mode: VolunteerMode) -> VolunteerRelayConfig {
    if !mode.enabled {
        return VolunteerRelayConfig::DISABLED;
    }
    let total = total_kbps(mode.bandwidth);
    VolunteerRelayConfig::new(
        MAX_TUNNELS,
        total,
        TUNNEL_KBPS.min(total),
        classes(mode.help_with_calls),
        RelayScope::SameWorkspace,
        IDLE,
        REQUESTS_PER_MINUTE,
    )
    .expect("every bandwidth choice is within the volunteer caps")
}

/// The session's settings for the account's choice. A pair whose TURN config is relay-only still
/// refuses PeerRelay in its own path offer, so no node-wide relay-only flag is needed here.
pub(crate) fn node_settings(settings: VolunteerSettings) -> NodeSettings {
    NodeSettings {
        volunteer: volunteer_config(settings.mode),
        use_policy: match settings.relay_use {
            PeerRelayConsent::Workspace => PeerRelayUse::Volunteers(RelayScope::SameWorkspace),
            PeerRelayConsent::Never => PeerRelayUse::Never,
        },
        relay_only: false,
    }
}

#[cfg(test)]
#[path = "settings_tests.rs"]
mod tests;
