//! A tunnel over any connection (docs/plans/vpn/02-pipelines.md): the `read` and `exec`
//! pipelines as plain async functions over [`PacketSource`] and [`PacketSink`] ends, and
//! [`get_vpn_packets`], the end a connection's datagram channel gives. Everything between the ends
//! is [`citadel_vpn`], pure. Starting a pipeline is spawning it; stopping it is dropping it.

#[cfg(not(target_family = "wasm"))]
mod connection_files;
mod connection_log;
mod connection_writer;
#[cfg(not(target_family = "wasm"))]
mod egress;
mod ended;
mod exec;
#[cfg(unix)]
mod exit;
#[cfg(not(target_family = "wasm"))]
pub mod exit_config;
mod heal;
mod host;
mod link;
#[cfg(not(target_family = "wasm"))]
mod machine_networks;
mod no_loop;
mod open_tunnels;
mod read;
mod recorder;
mod records;
mod revocable;
mod send;
mod wishes;

#[cfg(test)]
mod exec_changed_default_tests;
#[cfg(test)]
mod exec_connections_rig;
#[cfg(test)]
mod exec_connections_tests;
#[cfg(test)]
mod exec_path_tests;
#[cfg(test)]
mod exec_records_tests;
#[cfg(test)]
mod exec_rejoin_tests;
#[cfg(test)]
mod exec_reopen_tests;
#[cfg(test)]
mod exec_tests;
#[cfg(test)]
mod heal_tests;
#[cfg(test)]
mod mem;
#[cfg(test)]
mod mem_disk;
#[cfg(test)]
mod read_pressure_tests;
#[cfg(test)]
mod read_tests;
#[cfg(test)]
mod read_wishes_tests;
#[cfg(test)]
mod revocable_tests;

/// The OS end of the read pipeline and a Linux exit's `Serve` (docs/plans/vpn/05-os-packets.md,
/// 07-exit.md). Native only: a page has no device.
#[cfg(not(target_family = "wasm"))]
pub use citadel_tun as os;
/// Why a VPN packet may not go: what a [`Budget`] says instead of a size.
pub use citadel_types::proto::vpn::VpnPathRefusal;
pub use citadel_vpn;
pub use citadel_vpn::{Packet, PacketSink, PacketSource, Serve};
#[cfg(not(target_family = "wasm"))]
pub use connection_files::ConnectionFiles;
pub use connection_log::{CannotRecord, ConnectionLog, Keeping, RecordFiles, Verdict};
#[cfg(not(target_family = "wasm"))]
pub use egress::{ExitEgress, ExitRun, MachineExit, ReadyExit};
pub use ended::Ended;
pub use exec::{exec, ClientStream, ExecPolicy};
#[cfg(unix)]
pub use exit::{serve_exit, serve_held, ExitHold, ExitSetup};
pub use heal::{get_vpn_packets_healing, healing, HealingEnds, HealingSink, HealingSource};
pub use host::{ExitAdmitted, ExitClient, ExitHost, ExitSink, ExitSource};
pub use link::{get_vpn_packets, Budget, Room, VpnPacketSink, VpnPacketSource, Wants};
#[cfg(not(target_family = "wasm"))]
pub use machine_networks::{MachineNetworks, ThisMachine};
pub use no_loop::{no_loop, NoLoopSink, NoLoopSource};
pub use open_tunnels::OpenTunnels;
pub use read::{open, read};
pub use recorder::ConnectionRecording;
pub use records::{Recording, RecordsPort, WallClock};
pub use revocable::{Admitted, Lease, SharedSink};
pub use wishes::Wishes;
