//! What the tunnel's shell does its I/O through: the helper, the connection's VPN datagrams and
//! what it reads of the machine. The agent's are real; a test's are in memory.

use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_sdk::prelude::VpnWant;
use citadel_sdk::vpn::citadel_vpn::{IpNet, Plan};
use citadel_sdk::vpn::{Budget, PacketSink, PacketSource, Room};
use futures::future::BoxFuture;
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

/// Why a server's ends were not taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NotTaken {
    /// No connection to it yet, or not yet all it must say: tried again in a moment.
    NotYet,
    /// It is not to be used, for this reason.
    Unusable(VpnStopReason),
}

/// A server's connection's VPN datagrams, following each a recovery restores.
pub(crate) trait CitadelEnds: Send + 'static {
    type Source: PacketSource + 'static;
    type Sink: PacketSink + Budget + Room + 'static;
    type Want: Carried;
    fn take(&mut self, server: u64) -> Result<(Self::Source, Self::Sink), NotTaken>;
    /// The tunnel's want of VPN on the connection `sink` sends on, held while it uses or waits
    /// on it.
    fn want(sink: &Self::Sink) -> Self::Want;
}

/// A held want of VPN on a connection (`citadel_sdk::vpn::Wants`).
pub(crate) trait Carried: Send + 'static {
    /// Returns once the connection's path may carry VPN traffic.
    fn carried(&mut self) -> BoxFuture<'_, ()>;
}

impl Carried for VpnWant {
    fn carried(&mut self) -> BoxFuture<'_, ()> {
        Box::pin(VpnWant::carried(self))
    }
}

/// What the shell reads of the machine.
pub(crate) trait Surroundings: Send + 'static {
    /// The networks this machine is on now, for the overlap check.
    fn local_networks(&self) -> Vec<IpNet>;
    /// The agent's own servers and relays, reachable outside the tunnel (06 §6.4).
    fn carriers(&self) -> Vec<IpAddr>;
    fn now_ms(&self) -> u64;
}
