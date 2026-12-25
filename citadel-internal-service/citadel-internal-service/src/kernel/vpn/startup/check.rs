//! From the file as written to what the agent runs: every value checked, nothing defaulted.

use citadel_sdk::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_sdk::vpn::citadel_vpn::{
    ruleset, ClientChoices, ExitRules, IpNet, MasqueradePorts, OnAgentGone, Records, SendThrough,
};
use citadel_sdk::vpn::os::Performance;
use std::net::IpAddr;
use std::path::Path;

use super::raw::{RawBound, RawClient, RawExit, RawFile, RawOnAgentGone, RawProfile, RawRecords};
use super::{Account, ClientRole, ExitRole, Role, Startup, StartupError, STARTUP_VERSION};

/// Keys an earlier format had: named, with why, rather than refused as unknown.
pub(super) fn retired(file: &toml::Table) -> Result<(), StartupError> {
    /// Section, key, the name said, and why it is gone.
    const RETIRED: [(&str, &str, &str, &str); 2] = [
        (
            "client",
            "hold_limit_secs",
            "client.hold_limit_secs",
            "how long blocking outlives the agent is the agent's own, 10 minutes",
        ),
        (
            "account",
            "udp_port",
            "account.udp_port",
            "the agent's P2P UDP port is chosen by the system; remove udp_port",
        ),
    ];
    for (section, key, named, why) in RETIRED {
        let table = file.get(section).and_then(toml::Value::as_table);
        if table.is_some_and(|t| t.contains_key(key)) {
            return Err(StartupError::Retired { key: named, why });
        }
    }
    Ok(())
}

fn invalid(key: &'static str, why: impl ToString) -> StartupError {
    StartupError::Invalid {
        key,
        why: why.to_string(),
    }
}

fn absolute(key: &'static str, path: &Path) -> Result<(), StartupError> {
    match path.is_absolute() {
        true => Ok(()),
        false => Err(invalid(key, "must be an absolute path")),
    }
}

fn cidr(key: &'static str, text: &str) -> Result<IpNet, StartupError> {
    let (addr, prefix) = text
        .split_once('/')
        .ok_or_else(|| invalid(key, format!("{text:?} is not address/prefix")))?;
    let addr: IpAddr = addr.parse().map_err(|e| invalid(key, e))?;
    let prefix: u8 = prefix.parse().map_err(|e| invalid(key, e))?;
    IpNet::new(addr, prefix).map_err(|e| invalid(key, format!("{text}: {e:?}")))
}

fn pool(key: &'static str, text: &str, v4: bool) -> Result<Option<IpNet>, StartupError> {
    if text == "none" {
        return Ok(None);
    }
    let net = cidr(key, text)?;
    match net.addr().is_ipv4() == v4 {
        true => Ok(Some(net)),
        false => Err(invalid(key, format!("{text} is the other family"))),
    }
}

fn ports(text: &str) -> Result<MasqueradePorts, StartupError> {
    const KEY: &str = "exit.masquerade_ports";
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

fn bound(key: &'static str, raw: RawBound) -> Result<Bound<u32>, StartupError> {
    match raw {
        RawBound::AtMost(kbps) => Ok(Bound::AtMost(kbps)),
        RawBound::Word(word) if word == "unlimited" => Ok(Bound::Unlimited),
        RawBound::Word(word) => Err(invalid(
            key,
            format!("{word:?} is neither a number nor \"unlimited\""),
        )),
    }
}

fn client(raw: RawClient) -> Result<ClientRole, StartupError> {
    absolute("client.helper_socket", &raw.helper_socket)?;
    let send_through = match raw.send_through.as_slice() {
        [] => return Err(invalid("client.send_through", "names nothing to send")),
        [all] if all == "all" => SendThrough::All,
        nets => SendThrough::OnlyNetworks(
            nets.iter()
                .map(|n| cidr("client.send_through", n))
                .collect::<Result<_, _>>()?,
        ),
    };
    let on_agent_gone = match raw.on_agent_gone {
        RawOnAgentGone::Hold => OnAgentGone::Hold,
        RawOnAgentGone::Restore => OnAgentGone::Restore,
    };
    Ok(ClientRole {
        exit: raw.exit,
        choices: ClientChoices {
            send_through,
            local_network: raw.local_network,
            on_agent_gone,
            accept_overlap: false,
        },
        helper_socket: raw.helper_socket,
    })
}

fn exit(raw: RawExit) -> Result<ExitRole, StartupError> {
    absolute("exit.nft", &raw.nft)?;
    if !(1..=4).contains(&raw.resolvers.len()) {
        return Err(invalid("exit.resolvers", "names one to four resolvers"));
    }
    let resolvers = raw
        .resolvers
        .iter()
        .map(|r| {
            r.parse::<IpAddr>()
                .map_err(|e| invalid("exit.resolvers", format!("{r}: {e}")))
        })
        .collect::<Result<_, _>>()?;
    let rules = ExitRules {
        v4_pool: pool("exit.v4_pool", &raw.v4_pool, true)?,
        v6_prefix: pool("exit.v6_prefix", &raw.v6_prefix, false)?,
        resolvers,
        block_private_destinations: raw.block_private_destinations,
        block_outgoing_mail: raw.block_outgoing_mail,
        blocked_ports: raw.blocked_ports,
        new_connections_per_second: raw.new_connections_per_second,
        tracked_connections: raw.tracked_connections,
        masquerade_ports: ports(&raw.masquerade_ports)?,
    };
    // The renderer is the judge of the devices, the pools and the range: the table it would
    // write is the table the exit installs.
    ruleset(&rules, &raw.device, &raw.uplink).map_err(|e| invalid("exit", format!("{e:?}")))?;
    Ok(ExitRole {
        label: raw.label,
        region: raw.region,
        device: raw.device,
        uplink: raw.uplink,
        rules,
        limit: ResourceLimit {
            total: bound("exit.bandwidth_kbps_total", raw.bandwidth_kbps_total)?,
            per_peer: bound("exit.bandwidth_kbps_per_peer", raw.bandwidth_kbps_per_peer)?,
        },
        records: match raw.records {
            RawRecords::Counts => Records::Counts,
        },
        profile: match raw.profile {
            RawProfile::Balanced => Performance::Balanced,
            RawProfile::MaxThroughput => Performance::MaxThroughput,
        },
        nft: raw.nft,
    })
}

pub(super) fn file(raw: RawFile) -> Result<Startup, StartupError> {
    if raw.version != STARTUP_VERSION {
        return Err(StartupError::Version(raw.version));
    }
    absolute("account.password_file", &raw.account.password_file)?;
    let role = match (raw.client, raw.exit, &raw.relay) {
        (Some(_), Some(_), _) => return Err(StartupError::Roles("names both [client] and [exit]")),
        (Some(c), None, _) => Role::Client(client(c)?),
        (None, Some(e), _) => Role::Exit(exit(e)?),
        (None, None, Some(_)) => Role::RelayOnly,
        (None, None, None) => {
            return Err(StartupError::Roles("names no [client], [exit] or [relay]"))
        }
    };
    Ok(Startup {
        account: Account {
            server: raw.account.server,
            username: raw.account.username,
            password_file: raw.account.password_file,
        },
        accept: raw.peers.accept,
        role,
        vpn_relay: raw.relay.map(|r| r.vpn_relay),
    })
}
