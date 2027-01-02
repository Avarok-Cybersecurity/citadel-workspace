//! From the section as written to the exit it describes: every value checked.

use citadel_tun::{Offload, Performance, LINUX_CLIENT_DEVICE};
use citadel_vpn::{ruleset, ExitRules, IpNet, MasqueradePorts, OwnNetworks};
use std::net::IpAddr;

use super::raw::{ExitSection, RawBound, RawOffload, RawProfile, RawRecords};
use super::{ExitConfigError, ExitRole, MachineEnds, RecordsDefault, RecordsRule};
use crate::prelude::volunteer_relay::{Bound, ResourceLimit};

fn invalid(key: &'static str, why: impl ToString) -> ExitConfigError {
    ExitConfigError {
        key,
        why: why.to_string(),
    }
}

/// `text` as `address/prefix`, host bits clear.
pub fn parse_cidr(text: &str) -> Result<IpNet, String> {
    let (addr, prefix) = text
        .split_once('/')
        .ok_or_else(|| format!("{text:?} is not address/prefix"))?;
    let addr: IpAddr = addr.parse().map_err(|e| format!("{text}: {e}"))?;
    let prefix: u8 = prefix.parse().map_err(|e| format!("{text}: {e}"))?;
    IpNet::new(addr, prefix).map_err(|e| format!("{text}: {e:?}"))
}

fn pool(key: &'static str, text: &str, v4: bool) -> Result<Option<IpNet>, ExitConfigError> {
    if text == "none" {
        return Ok(None);
    }
    let net = parse_cidr(text).map_err(|why| invalid(key, why))?;
    match net.addr().is_ipv4() == v4 {
        true => Ok(Some(net)),
        false => Err(invalid(key, format!("{text} is the other family"))),
    }
}

fn ports(text: &str) -> Result<MasqueradePorts, ExitConfigError> {
    const KEY: &str = "masquerade_ports";
    if text == "any" {
        return Ok(MasqueradePorts::Any);
    }
    let (first, last) = text
        .split_once('-')
        .ok_or_else(|| invalid(KEY, format!("{text:?} is neither \"any\" nor first-last")))?;
    let first = first.parse().map_err(|e| invalid(KEY, e))?;
    let last = last.parse().map_err(|e| invalid(KEY, e))?;
    Ok(MasqueradePorts::Range { first, last })
}

fn bound(key: &'static str, raw: RawBound) -> Result<Bound<u32>, ExitConfigError> {
    match raw {
        RawBound::AtMost(kbps) => Ok(Bound::AtMost(kbps)),
        RawBound::Word(word) if word == "unlimited" => Ok(Bound::Unlimited),
        RawBound::Word(word) => Err(invalid(
            key,
            format!("{word:?} is neither a number nor \"unlimited\""),
        )),
    }
}

const MOST_DAYS: u16 = 365;

fn records(raw: RawRecords, days: u16, most_mb: u32) -> Result<RecordsRule, ExitConfigError> {
    if !(1..=MOST_DAYS).contains(&days) {
        let why = format!("{days} is not from 1 to {MOST_DAYS}");
        return Err(invalid("records_days", why));
    }
    if most_mb == 0 {
        return Err(invalid("records_most_mb", "must be at least 1"));
    }
    Ok(RecordsRule {
        default: match raw {
            RawRecords::Workspace => RecordsDefault::Workspace,
            RawRecords::On => RecordsDefault::On,
            RawRecords::Off => RecordsDefault::Off,
        },
        days,
        most_bytes: u64::from(most_mb) * 1_000_000,
    })
}

impl ExitSection {
    /// The exit this section describes, or the first value that cannot be used.
    pub fn check(self) -> Result<ExitRole, ExitConfigError> {
        let raw = self;
        if !raw.nft.is_absolute() {
            return Err(invalid("nft", "must be an absolute path"));
        }
        if !(1..=4).contains(&raw.resolvers.len()) {
            return Err(invalid("resolvers", "names one to four resolvers"));
        }
        // The device of this computer's own tunnel. The exit has one of its own, and what it
        // forwards leaves by the machine's uplink, whatever the computer's own traffic does.
        if [&raw.device, &raw.uplink]
            .iter()
            .any(|name| *name == LINUX_CLIENT_DEVICE)
        {
            let why = format!("{LINUX_CLIENT_DEVICE} is this computer's own tunnel");
            return Err(invalid("device, uplink", why));
        }
        let resolvers = raw
            .resolvers
            .iter()
            .map(|r| {
                r.parse::<IpAddr>()
                    .map_err(|e| invalid("resolvers", format!("{r}: {e}")))
            })
            .collect::<Result<_, _>>()?;
        let rules = ExitRules {
            v4_pool: pool("v4_pool", &raw.v4_pool, true)?,
            v6_prefix: pool("v6_prefix", &raw.v6_prefix, false)?,
            resolvers,
            block_private_destinations: raw.block_private_destinations,
            block_outgoing_mail: raw.block_outgoing_mail,
            blocked_ports: raw.blocked_ports,
            new_connections_per_second: raw.new_connections_per_second,
            new_connections_per_second_total: raw.new_connections_per_second_total,
            tracked_connections: raw.tracked_connections,
            tracked_connections_total: raw.tracked_connections_total,
            masquerade_ports: ports(&raw.masquerade_ports)?,
        };
        // The renderer is the judge of the devices, the pools and the range: the table it would
        // write is the table the exit installs.
        let _table = ruleset(&rules, &OwnNetworks::default(), &raw.device, &raw.uplink)
            .map_err(|e| invalid("device, uplink, pools", format!("{e:?}")))?;
        Ok(ExitRole {
            label: raw.label,
            region: raw.region,
            rules,
            limit: ResourceLimit {
                total: bound("bandwidth_kbps_total", raw.bandwidth_kbps_total)?,
                per_peer: bound("bandwidth_kbps_per_peer", raw.bandwidth_kbps_per_peer)?,
            },
            records: records(raw.records, raw.records_days, raw.records_most_mb)?,
            profile: match raw.profile {
                RawProfile::Balanced => Performance::Balanced,
                RawProfile::MaxThroughput => Performance::MaxThroughput,
            },
            machine: Some(MachineEnds {
                device: raw.device,
                uplink: raw.uplink,
                offload: match raw.offload {
                    RawOffload::On => Offload::On,
                    RawOffload::Off => Offload::Off,
                },
                nft: raw.nft,
            }),
        })
    }
}
