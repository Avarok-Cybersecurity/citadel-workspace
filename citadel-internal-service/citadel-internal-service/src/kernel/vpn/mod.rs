//! VPN on this agent (docs/plans/vpn/): what each account chose and agreed to, kept under the
//! agent's reserved keys, and what this agent can do. Compiled only with the `vpn` feature.

pub(crate) mod act;
pub(crate) mod address_seen;
pub(crate) mod advertised;
pub(crate) mod advertised_watch;
pub(crate) mod block;
pub(crate) mod carriers;
pub(crate) mod consents;
pub(crate) mod drive;
pub(crate) mod ended;
pub(crate) mod ended_notice;
pub(crate) mod helper_approval;
pub(crate) mod list_key;
pub(crate) mod meet;
pub(crate) mod off;
pub(crate) mod own_choice;
#[cfg(unix)]
pub(crate) mod own_connections;
#[cfg(unix)]
pub(crate) mod own_door;
pub(crate) mod own_egress;
pub(crate) mod own_traffic;
pub(crate) mod protection;
pub(crate) mod respond;
#[cfg(unix)]
pub(crate) mod server_addresses;
pub(crate) mod signed_in;
pub(crate) mod signed_out;
pub(crate) mod start;
pub(crate) mod startup;
pub(crate) mod store;
pub(crate) mod support;
pub(crate) mod tap_udp;
pub(crate) mod taps;
pub(crate) mod tunnel;
#[cfg(unix)]
pub(crate) mod turn_off;
pub(crate) mod unattended;
mod untold;
pub(crate) mod usable;
pub(crate) mod windows;

pub(crate) use tunnel::core::KeyDoubt;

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

/// With the kill switch on, how long the internet stays blocked once Citadel itself stops or the
/// workspace is away (12 §12.3; the owner's ten minutes). The helper counts it and has the one
/// value; the page gives the same number for a reconnect that is given up, and reads it from
/// `VpnView::kill_switch_hold_secs`.
pub(crate) use citadel_vpn_helper_client::wire::KILL_SWITCH_HOLD_SECS;
const _: () = assert!(GIVES_UP_AFTER_SECS == KILL_SWITCH_HOLD_SECS as u64);
