//! One account's tunnel: the decisions ([`core`]) and, around them, the shell that runs the
//! helper, the device and the pipelines through [`ports`].

// The agent starts a tunnel from its VPN requests next (lane vpn-sdk a4); until then only the
// tests drive it.
#![cfg_attr(not(test), allow(dead_code))]

pub(crate) mod ask;
pub(crate) mod core;
mod core_next;
pub(crate) mod ports;
pub(crate) mod shell;
