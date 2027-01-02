//! The VPN's one new kind of I/O (docs/plans/vpn/05-os-packets.md): [`get_from_os`] turns an OS
//! packet device into a [`citadel_vpn::PacketSource`] and [`citadel_vpn::PacketSink`] with an
//! [`OsGuard`] that restores the machine when dropped, and [`exit_serve`] is a Linux exit's
//! [`citadel_vpn::Serve`]. tun-rs, threads, batching and offload stay inside: nothing above can
//! tell which I/O profile runs.
//!
//! Reached only through citadel_sdk's `vpn` feature on native targets; the device itself is Unix
//! only for now (Windows is the helper's pipe, phase 2). The unsafe code of adopting
//! a descriptor is in one function (`adopt.rs`); everything else forbids it.
#![deny(unsafe_code)]

pub mod batch;
pub mod config;
pub mod egress;
mod egress_state;
mod guard;
#[cfg(unix)]
mod stop;
mod vet;

#[cfg(unix)]
mod adopt;
#[cfg(unix)]
mod balanced;
#[cfg(target_os = "linux")]
mod balanced_offload;
#[cfg(unix)]
mod device_io;
#[cfg(unix)]
mod ends;
#[cfg(unix)]
mod exit;
#[cfg(any(target_os = "linux", target_os = "macos"))]
mod helper_device;
#[cfg(target_os = "linux")]
mod nft;
#[cfg(unix)]
mod open;
#[cfg(target_os = "linux")]
mod routing;
#[cfg(unix)]
mod threads;

#[cfg(test)]
mod config_tests;
#[cfg(test)]
mod egress_tests;
#[cfg(test)]
mod fake_kernel;
#[cfg(test)]
mod guard_tests;

pub use citadel_vpn::{Family, Sysctl, V6Probe};
pub use config::{
    provisional_defaults, ConfigError, DeviceSource, NodeKind, Offload, OpenDevice, OsPackets,
    Performance, Setup, MIN_MTU,
};
pub use egress::{add_egress, apply_table, EgressError, EgressPort, EgressWatch};
pub use egress_state::{undo_step, Egress};
pub use guard::OsGuard;

#[cfg(unix)]
pub use ends::{OsPacketSink, OsPacketSource};
#[cfg(unix)]
pub use exit::{adopt_exit, exit_serve, gateway_addresses, ExitServe, GatewayError};
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub use helper_device::{HelperDevice, LINUX_CLIENT_DEVICE};
#[cfg(target_os = "linux")]
pub use nft::NftEgress;
#[cfg(unix)]
pub use open::get_from_os;
#[cfg(unix)]
pub use threads::INBOUND_QUEUE;
