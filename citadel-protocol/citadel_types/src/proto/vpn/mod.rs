//! VPN vocabulary (docs/plans/vpn/09-build-flag.md §9.1): only the numbers a build with the `vpn`
//! feature and one without must agree on to interoperate. Everything that reads or writes a VPN
//! body or frame is the `citadel_vpn` crate, compiled only with the feature.

mod tag;

pub use tag::{forwards, CHANNEL_TUNNEL_VPN, DROPPED_VPN_RELAY_OFF, UDP_CMD_AUX_VPN};
