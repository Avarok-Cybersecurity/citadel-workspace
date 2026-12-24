//! The Linux exit's [`Serve`] (docs/plans/vpn/07-exit.md §7.1): a second `get_from_os()` device
//! configured as a gateway, and the kernel's forwarding and NAT from the rendered ruleset. The
//! kernel does the routing; this file only wires the pieces and their order.

use citadel_vpn::{ExitRules, IpNet, Serve};
use std::io;
use std::net::IpAddr;

use crate::egress::{add_egress, EgressPort, EgressWatch};
use crate::ends::{OsPacketSink, OsPacketSource};
use crate::guard::OsGuard;
use crate::open::get_from_os;
use crate::OsPackets;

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

/// The gateway device's own addresses: host 1 of the v4 pool (citadel_vpn's `ExitTable` grants
/// from host 2) and interface 1 of the v6 /64, each with the pool's prefix, so the kernel routes
/// the whole pool to the device.
pub fn gateway_addresses(rules: &ExitRules) -> Vec<IpNet> {
    let v4 = rules
        .v4_pool
        .and_then(|p| Some((IpAddr::V4(p.v4_host(1)?), p.prefix())));
    let v6 = rules
        .v6_prefix
        .and_then(|p| Some((IpAddr::V6(p.v6_with_interface(1)?), p.prefix())));
    v4.into_iter()
        .chain(v6)
        .filter_map(|(a, prefix)| IpNet::new(a, prefix).ok())
        .collect()
}

/// Opens the gateway device named `tun`, then switches on forwarding and installs the egress
/// table for traffic leaving by `uplink`. The guard undoes the egress first and closes the device
/// last; the watch says whether the forwarding switches are still on.
pub fn exit_serve<P: EgressPort>(
    device: OsPackets,
    tun: &str,
    rules: &ExitRules,
    uplink: &str,
    port: P,
) -> io::Result<(ExitServe, OsGuard, EgressWatch<P>)> {
    let (responses, requests, mut guard) = get_from_os(device)?;
    let watch = add_egress(&mut guard, rules, tun, uplink, port)?;
    Ok((
        ExitServe {
            requests,
            responses,
        },
        guard,
        watch,
    ))
}
