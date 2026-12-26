//! VPN on this agent (docs/plans/vpn/): what each account chose and agreed to, kept under the
//! agent's reserved keys, and what this agent can do. Compiled only with the `vpn` feature.

pub(crate) mod act;
pub(crate) mod advertised;
pub(crate) mod advertised_watch;
#[cfg(unix)]
mod carriers;
pub(crate) mod consents;
pub(crate) mod drive;
pub(crate) mod ended_notice;
pub(crate) mod helper_approval;
pub(crate) mod list_key;
pub(crate) mod meet;
#[cfg(unix)]
pub(crate) mod own_connections;
pub(crate) mod protection;
pub(crate) mod respond;
pub(crate) mod start;
pub(crate) mod startup;
pub(crate) mod store;
pub(crate) mod support;
pub(crate) mod tap_udp;
pub(crate) mod taps;
pub(crate) mod tunnel;
pub(crate) mod unattended;
pub(crate) mod usable;

/// How long a workspace server that cannot be reached is tried for before the session, and with
/// it the tunnel, is given up.
const GIVES_UP_AFTER_SECS: u64 = super::reconnect::policy::SERVER_RECONNECT
    .give_up_after
    .as_secs();

/// How long a link that died is healed for before its session ends: the waits between the SDK's
/// tries. A link healed without a bound never ends its session this way.
pub(crate) fn link_heals_for_ms() -> u64 {
    let heal = citadel_sdk::prelude::PRODUCTION_LINK_POLICY.heal;
    let waits = heal.max_attempts.map_or(0, |tries| tries.saturating_sub(1));
    let healing: std::time::Duration = (0..waits).map(|n| heal.backoff.wait(n)).sum();
    healing.as_millis() as u64
}

/// With the kill switch on, how long the internet stays blocked after Citadel itself stops,
/// before the helper restores it (12 §12.3; the owner's ten minutes): the time an unreachable
/// workspace is given, because the page gives one number for both. Sent with every tunnel and
/// shown on the page from `VpnView::kill_switch_hold_secs`.
pub(crate) const KILL_SWITCH_HOLD_SECS: u32 = GIVES_UP_AFTER_SECS as u32;
const _: () = assert!(GIVES_UP_AFTER_SECS <= citadel_vpn_helper_client::wire::MAX_HOLD_SECS as u64);
