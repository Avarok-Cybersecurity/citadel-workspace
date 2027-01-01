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
pub(crate) mod lend;
pub(crate) mod lending;
pub(crate) mod list_key;
pub(crate) mod meet;
pub(crate) mod my_records;
pub(crate) mod off;
pub(crate) mod offering;
pub(crate) mod other_end;
pub(crate) mod own_choice;
#[cfg(unix)]
pub(crate) mod own_connections;
#[cfg(unix)]
pub(crate) mod own_door;
pub(crate) mod own_egress;
pub(crate) mod own_traffic;
pub(crate) mod people;
pub(crate) mod person_news;
pub(crate) mod protection;
mod reachable;
mod records_folder;
mod records_follow;
pub(crate) mod respond;
pub(crate) mod serve;
pub(crate) mod served_again;
mod served_routes;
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
pub(crate) mod tray;
pub(crate) mod tunnel;
#[cfg(unix)]
pub(crate) mod turn_off;
pub(crate) mod unattended;
mod untold;
pub(crate) mod usable;
pub(crate) mod windows;
pub(crate) mod workspace_servers;

pub(crate) use tunnel::core::KeyDoubt;
