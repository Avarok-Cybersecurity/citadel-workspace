//! A tunnel over any connection (docs/plans/vpn/02-pipelines.md): the `read` and `exec`
//! pipelines as plain async functions over [`PacketSource`] and [`PacketSink`] ends, and
//! [`get_vpn_packets`], the end a connection's datagram channel gives. Everything between the ends
//! is [`citadel_vpn`], pure. Starting a pipeline is spawning it; stopping it is dropping it.

mod ended;
mod exec;
mod heal;
mod link;
mod read;
mod send;

#[cfg(test)]
mod exec_tests;
#[cfg(test)]
mod heal_tests;
#[cfg(test)]
mod mem;
#[cfg(test)]
mod read_tests;

pub use citadel_vpn;
pub use citadel_vpn::{Packet, PacketSink, PacketSource, Serve};
pub use ended::Ended;
pub use exec::{exec, ClientStream, ExecPolicy};
pub use heal::{get_vpn_packets_healing, healing, HealingEnds, HealingSink, HealingSource};
pub use link::{get_vpn_packets, Budget, VpnPacketSink, VpnPacketSource};
pub use read::{open, read};
