//! The `Plan` the privileged helper executes (docs/plans/vpn/06-client-os.md §6.1, 07-exit.md
//! §7.8): typed data, computed by the pure `plan` transform, checked again by the helper before
//! anything changes. A Plan holds no path, no command, no free text and no interface name: the
//! helper names the device itself. Each step has exactly one undo, and restoring a Plan undoes its
//! steps newest first. The journal's file format is the helper's.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;

use crate::if_addr::IfAddr;
use crate::local_net::widest;
use crate::net::IpNet;

/// The Plan format this crate writes and reads. A helper refuses any other.
pub const PLAN_VERSION: u16 = 1;
pub const MAX_STEPS: usize = 64;
pub const MAX_ROUTES: usize = 48;
pub const MAX_RESOLVERS: usize = 4;
pub const MAX_BLOCKED_PORTS: usize = 32;

/// Whose machine the Plan changes.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PlanRole {
    Client,
    /// A Linux node whose role is `server`: a gateway device, forwarding and NAT.
    Exit,
}

/// What the helper does when the agent's connection closes without a stop (the kill switch, 06
/// §6.5). Explicit in every Plan: decision 7 changes the value the agent writes, not this shape.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum OnAgentGone {
    /// Keep the blocking rules: traffic waits.
    Hold,
    /// Undo every step.
    Restore,
}

/// Where a route points.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Via {
    /// The device the Plan opened.
    Tunnel,
    /// The default gateway the machine had before the Plan: an exception to a full tunnel.
    OriginalGateway,
}

/// The firewall's fixed shapes. The helper renders each into its OS's rules; nothing else can
/// be asked for.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum FirewallRule {
    /// Only the tunnel, loopback, the agent's own sockets and address configuration may leave;
    /// plus the local network when `local_network`.
    TunnelOnly { local_network: bool },
    /// DNS to anything but these is blocked on every other interface.
    DnsOnlyTo { resolvers: Vec<IpAddr> },
    /// IPv6 is captured and answered "no route" at once (an exit without IPv6, 06 §6.5).
    RefuseIpv6,
    /// These networks may leave only by the tunnel; every other one is left alone (a tunnel for
    /// chosen networks). Says nothing of DNS: names in them are asked of the system's resolver.
    OnlyByTunnel { networks: Vec<IpNet> },
}

/// An exit's egress policy (07 §7.6), rendered by the pure `ruleset` transform.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ExitRules {
    pub v4_pool: Option<IpNet>,
    pub v6_prefix: Option<IpNet>,
    pub resolvers: Vec<IpAddr>,
    pub block_private_destinations: bool,
    pub block_outgoing_mail: bool,
    pub blocked_ports: Vec<u16>,
    /// New connections a second, for each client and for all of them together.
    pub new_connections_per_second: u32,
    pub new_connections_per_second_total: u32,
    /// Open connections, for each client and for all of them together.
    pub tracked_connections: u32,
    pub tracked_connections_total: u32,
    /// The ports the exit translates its clients' TCP and UDP into. Explicit: a host that also
    /// runs a TURN relay keeps them clear of the relay's range (deploy/turn/limits.mjs).
    pub masquerade_ports: MasqueradePorts,
}

/// Where an exit's NAT puts its clients' TCP and UDP source ports.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum MasqueradePorts {
    /// Wherever the kernel chooses.
    Any,
    /// Within `first..=last`, chosen at random.
    Range { first: u16, last: u16 },
}

/// One change to the machine.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Step {
    OpenDevice {
        mtu: u16,
    },
    AddAddress {
        addr: IpAddr,
        prefix: u8,
    },
    AddRoute {
        net: IpNet,
        via: Via,
    },
    SetDns {
        resolvers: Vec<IpAddr>,
    },
    Firewall(FirewallRule),
    /// Exit only: forwarding on for the device, and the rendered egress and NAT table.
    ExitEgress(ExitRules),
}

/// The one way to take a [`Step`] back.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Undo {
    CloseDevice,
    RemoveAddress {
        addr: IpAddr,
        prefix: u8,
    },
    RemoveRoute {
        net: IpNet,
        via: Via,
    },
    /// Put back the resolvers the journal recorded before the step.
    RestoreDns,
    RemoveFirewall(FirewallRule),
    RemoveExitEgress,
}

impl Step {
    fn reserves(&self) -> Vec<IpNet> {
        match self {
            Step::AddAddress { addr, prefix } => IfAddr::new(*addr, *prefix)
                .map(|a| vec![a.network()])
                .unwrap_or_default(),
            Step::SetDns { resolvers } => resolvers.iter().map(|r| IpNet::host(*r)).collect(),
            _ => Vec::new(),
        }
    }

    pub fn undo(&self) -> Undo {
        match self {
            Step::OpenDevice { .. } => Undo::CloseDevice,
            Step::AddAddress { addr, prefix } => Undo::RemoveAddress {
                addr: *addr,
                prefix: *prefix,
            },
            Step::AddRoute { net, via } => Undo::RemoveRoute {
                net: *net,
                via: *via,
            },
            Step::SetDns { .. } => Undo::RestoreDns,
            Step::Firewall(rule) => Undo::RemoveFirewall(rule.clone()),
            Step::ExitEgress(_) => Undo::RemoveExitEgress,
        }
    }
}

/// What the helper is asked to do.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Plan {
    pub version: u16,
    pub role: PlanRole,
    pub on_agent_gone: OnAgentGone,
    pub steps: Vec<Step>,
}

impl Plan {
    /// What only the tunnel may carry (06 §6.5): the networks of the tunnel's own addresses and
    /// the resolvers it sets, with no overlap among them. Empty unless the Plan is a full tunnel.
    pub fn reserved(&self) -> Vec<IpNet> {
        let full = self
            .steps
            .iter()
            .any(|s| matches!(s, Step::Firewall(FirewallRule::TunnelOnly { .. })));
        if !full {
            return Vec::new();
        }
        let nets: Vec<IpNet> = self.steps.iter().flat_map(Step::reserves).collect();
        widest(&nets)
    }

    /// The same Plan with the local network allowed or not.
    pub fn with_local_network(&self, allowed: bool) -> Plan {
        let mut plan = self.clone();
        for step in &mut plan.steps {
            if let Step::Firewall(FirewallRule::TunnelOnly { local_network }) = step {
                *local_network = allowed;
            }
        }
        plan
    }

    /// The undo of the first `taken` steps, newest first: exactly what a half-applied Plan
    /// changed, and nothing else.
    pub fn restore(&self, taken: usize) -> Vec<Undo> {
        self.steps[..taken.min(self.steps.len())]
            .iter()
            .rev()
            .map(Step::undo)
            .collect()
    }

    pub fn encode(&self) -> Vec<u8> {
        bincode::serialize(self).expect("a plan always serializes")
    }

    /// The helper's reader: strict bincode (no trailing bytes, bounded), then [`Self::check`].
    pub fn decode(bytes: &[u8]) -> Result<Plan, crate::PlanError> {
        let plan: Plan = crate::codec::decode_strict(bytes).map_err(crate::PlanError::Decode)?;
        plan.check()?;
        Ok(plan)
    }
}
