//! What the tunnel's shell does its I/O through: the helper, the connection's VPN datagrams and
//! what it reads of the machine. The agent's are real; a test's are in memory.

use citadel_sdk::vpn::citadel_vpn::{IpNet, Plan};
use citadel_sdk::vpn::{Budget, PacketSink, PacketSource};
use std::net::IpAddr;

/// The device the helper opened, adopted: its packets and whatever must live as long.
pub(crate) struct Device {
    pub(crate) source: Box<dyn PacketSource>,
    pub(crate) sink: Box<dyn PacketSink>,
    pub(crate) held: Box<dyn Send>,
}

/// The privileged helper. Its calls block: the shell makes them off the event loop.
pub(crate) trait Helper: Send + 'static {
    fn apply(
        &mut self,
        plan: &Plan,
        carriers: Vec<IpAddr>,
        hold_limit_secs: u32,
    ) -> Result<Device, String>;
    fn stop(&mut self) -> Result<(), String>;
}

/// A server's connection's VPN datagrams, following each a recovery restores.
pub(crate) trait CitadelEnds: Send + 'static {
    type Source: PacketSource + 'static;
    type Sink: PacketSink + Budget + 'static;
    fn take(&mut self, server: u64) -> Option<(Self::Source, Self::Sink)>;
}

/// What the shell reads of the machine.
pub(crate) trait Surroundings: Send + 'static {
    /// The networks this machine is on now, for the overlap check.
    fn local_networks(&self) -> Vec<IpNet>;
    /// The agent's own servers and relays, reachable outside the tunnel (06 §6.4).
    fn carriers(&self) -> Vec<IpAddr>;
    fn now_ms(&self) -> u64;
}
