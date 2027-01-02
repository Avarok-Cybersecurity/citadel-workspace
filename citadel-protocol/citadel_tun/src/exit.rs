//! The Linux exit's [`Serve`] (docs/plans/vpn/07-exit.md §7.1): a second `get_from_os()` device
//! configured as a gateway, and the kernel's forwarding and NAT from the rendered ruleset. The
//! kernel does the routing; this file only wires the pieces and their order.

use citadel_vpn::{ExitRules, IfAddr, IpNet, OwnNetworks, Serve};
use std::io;
use std::net::IpAddr;

use crate::egress::{add_egress, EgressPort, EgressWatch};
use crate::ends::{OsPacketSink, OsPacketSource};
use crate::guard::OsGuard;
use crate::open::get_from_os;
use crate::{DeviceSource, Offload, OsPackets, Performance};

/// The exit's egress as the `exec` pipeline sees it: requests go out, responses come back.
pub struct ExitServe {
    requests: OsPacketSink,
    responses: OsPacketSource,
}

impl Serve for ExitServe {
    type Requests = OsPacketSink;
    type Responses = OsPacketSource;
    fn split(self) -> (OsPacketSink, OsPacketSource) {
        (self.requests, self.responses)
    }
}

/// A pool the gateway cannot take its own address in.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum GatewayError {
    /// The v4 pool has no host 1.
    NoV4Host(IpNet),
    /// The v6 prefix is not a /64.
    V6NotA64(IpNet),
}

impl std::fmt::Display for GatewayError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoV4Host(pool) => {
                write!(f, "the v4 pool {pool:?} has no address for the gateway")
            }
            Self::V6NotA64(prefix) => write!(f, "the v6 prefix {prefix:?} is not a /64"),
        }
    }
}

impl std::error::Error for GatewayError {}

impl From<GatewayError> for io::Error {
    fn from(e: GatewayError) -> Self {
        io::Error::new(io::ErrorKind::InvalidInput, e)
    }
}

/// The gateway device's own addresses: host 1 of the v4 pool (citadel_vpn's `ExitTable` grants
/// from host 2) and interface 1 of the v6 /64, each with the pool's prefix, so the kernel routes
/// the whole pool to the device.
pub fn gateway_addresses(rules: &ExitRules) -> Result<Vec<IfAddr>, GatewayError> {
    let gateway = |addr: IpAddr, pool: IpNet| {
        IfAddr::new(addr, pool.prefix()).expect("an address of the pool's family fits its prefix")
    };
    let v4 = rules
        .v4_pool
        .map(|p| {
            Ok(gateway(
                p.v4_host(1).ok_or(GatewayError::NoV4Host(p))?.into(),
                p,
            ))
        })
        .transpose()?;
    let v6 = rules
        .v6_prefix
        .map(|p| {
            Ok(gateway(
                p.v6_with_interface(1)
                    .ok_or(GatewayError::V6NotA64(p))?
                    .into(),
                p,
            ))
        })
        .transpose()?;
    Ok(v4.into_iter().chain(v6).collect())
}

/// Opens the gateway device named `tun`, then switches on forwarding and installs the egress
/// table for traffic leaving by `uplink` on a machine whose own networks are `own`. The guard undoes the egress first and closes the device
/// last; the watch says whether the forwarding switches are still on.
pub fn exit_serve<P: EgressPort>(
    device: OsPackets,
    rules: &ExitRules,
    own: OwnNetworks,
    (tun, uplink): (&str, &str),
    port: P,
) -> io::Result<(ExitServe, OsGuard, EgressWatch<P>)> {
    let (responses, requests, mut guard) = get_from_os(device)?;
    let watch = add_egress(&mut guard, rules, own, (tun, uplink), port)?;
    Ok((
        ExitServe {
            requests,
            responses,
        },
        guard,
        watch,
    ))
}

/// The exit's device as a privileged helper opened it and handed it over, configured and with the
/// egress around it: only its packets are this process's. The guard closes this end.
pub fn adopt_exit(
    device: std::os::fd::OwnedFd,
    mtu: u16,
    profile: Performance,
) -> io::Result<(ExitServe, OsGuard)> {
    let (responses, requests, guard) = get_from_os(OsPackets {
        device: DeviceSource::Adopt(device),
        mtu,
        profile,
        offload: Offload::Off, // The device was opened without it.
    })?;
    let serve = ExitServe {
        requests,
        responses,
    };
    Ok((serve, guard))
}

#[cfg(test)]
#[path = "exit_tests.rs"]
mod tests;
