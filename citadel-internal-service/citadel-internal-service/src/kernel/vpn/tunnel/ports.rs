//! What the tunnel's shell does its I/O through: the helper, the connection's VPN datagrams and
//! what it reads of the machine. The agent's are real; a test's are in memory.

use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_sdk::prelude::VpnWant;
use citadel_sdk::vpn::citadel_vpn::{IpNet, Plan};
use citadel_sdk::vpn::{Budget, PacketSink, PacketSource, Room};
use futures::future::BoxFuture;
use std::net::IpAddr;
use tokio::sync::watch;

use super::paths::Paths;
use crate::kernel::vpn::my_records::MyRecords;
use crate::kernel::vpn::protection::Protection;
use crate::kernel::vpn::store::Known;

/// The device the helper opened, adopted: its packets and whatever must live as long.
pub(crate) struct Device {
    pub(crate) source: Box<dyn PacketSource>,
    pub(crate) sink: Box<dyn PacketSink>,
    pub(crate) held: Box<dyn Send>,
}

/// Why a call to the helper did not do what it asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum HelperFailure {
    /// It answered no; nothing of what was asked is in force.
    Refused(String),
    /// Its rules are in force, and the device it opened could not be used.
    NoDevice(String),
    /// No helper answered: nothing was asked of it.
    NotReached(String),
    /// It went away before it answered.
    Gone(String),
}

/// The privileged helper. Its calls block: the shell makes them off the event loop, one after
/// the other. A connection that ended is let go, and the next call opens another.
pub(crate) trait Helper: Send + 'static {
    fn apply(&mut self, plan: &Plan, carriers: Vec<IpAddr>) -> Result<Device, HelperFailure>;
    /// Blocks with no tunnel.
    fn hold(&mut self) -> Result<InPlace, HelperFailure>;
    /// Says that the agent is there. Opens no connection: with none it is `NotReached`.
    fn alive(&mut self) -> Result<InPlace, HelperFailure>;
    fn stop(&mut self) -> Result<(), HelperFailure>;
    /// What the helper said by itself since the last call, or that its connection has ended:
    /// asked between calls, each told once.
    fn news(&mut self) -> Option<News>;
    /// The tunnel was turned on at `at_ms`, while it was off: a turn-off from before that is over.
    /// Asks the helper nothing.
    fn turned_on(&mut self, at_ms: u64);
    /// Says that the end it told of last is known here: until then it tells every agent anew.
    fn end_heard(&mut self) -> Result<(), HelperFailure>;
}

/// What of a tunnel's the helper has in force.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum InPlace {
    Nothing,
    Rules,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum News {
    /// It took the agent for dead: everything is put back.
    Ended(u64),
    /// A person turned the VPN off outside this agent.
    TurnedOff(u64),
    /// The connection ended.
    Gone,
}

/// Why a server's ends were not taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NotTaken {
    /// No connection to it yet, or not yet all it must say: tried again in a moment.
    NotYet,
    /// An earlier tunnel on its connection has not let go of it yet: tried again in a moment.
    StillClosing,
    /// It is connected through the workspace's server alone, and no other way was found: that one
    /// never carries a VPN. Tried again in a moment.
    NoPath,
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
    /// What the account lets servers keep of it, now and as it changes.
    fn records(&self) -> watch::Receiver<MyRecords>;
    /// The paths the account's connections take.
    fn paths(&self) -> &dyn Paths;
    /// Where it is said that a machine nobody watches lost its VPN, or has it back.
    fn protection(&self) -> &Protection;
    /// Tells the person, who may not be looking at the page, that their traffic goes out without
    /// the VPN again.
    fn exposed(&self, why: VpnStopReason);
    /// Saves an end the helper told of, so that it is not told twice and a turn-off outlasts a
    /// restart: whether the helper may forget it.
    fn save_end(&self, end: Known) -> BoxFuture<'static, bool>;
}

/// The MTU the plan opens its device at.
#[cfg(unix)]
pub(super) fn device_mtu(plan: &Plan) -> Option<u16> {
    plan.steps.iter().find_map(|step| match step {
        citadel_sdk::vpn::citadel_vpn::Step::OpenDevice { mtu } => Some(*mtu),
        _ => None,
    })
}

/// The addresses the plan gives its device.
#[cfg(unix)]
pub(super) fn addresses(plan: &Plan) -> Vec<std::net::IpAddr> {
    let given = plan.steps.iter().filter_map(|step| match step {
        citadel_sdk::vpn::citadel_vpn::Step::AddAddress { addr, .. } => Some(*addr),
        _ => None,
    });
    given.collect()
}
