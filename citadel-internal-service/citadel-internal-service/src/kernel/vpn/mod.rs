//! VPN on this agent (docs/plans/vpn/): what each account chose and agreed to, kept under the
//! agent's reserved keys, and what this agent can do. Compiled only with the `vpn` feature.

pub(crate) mod act;
pub(crate) mod address_seen;
pub(crate) mod advertised;
pub(crate) mod advertised_watch;
pub(crate) mod block;
pub(crate) mod carriers;
pub(crate) mod confirm_me;
pub(crate) mod consents;
pub(crate) mod drive;
pub(crate) mod ended;
pub(crate) mod ended_notice;
pub(crate) mod helper_approval;
/// Unused until a person's own exit has its settings, which start it.
#[cfg_attr(not(test), expect(dead_code))]
pub(crate) mod lending;
pub(crate) mod list_key;
pub(crate) mod meet;
pub(crate) mod off;
pub(crate) mod offering;
pub(crate) mod own_choice;
#[cfg(unix)]
pub(crate) mod own_connections;
#[cfg(unix)]
pub(crate) mod own_door;
pub(crate) mod own_egress;
pub(crate) mod own_traffic;
pub(crate) mod people;
pub(crate) mod protection;
pub(crate) mod respond;
#[cfg(unix)]
pub(crate) mod server_addresses;
pub(crate) mod signed_in;
pub(crate) mod signed_out;
pub(crate) mod standings;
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
