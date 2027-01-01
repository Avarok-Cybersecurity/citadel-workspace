//! From the file as written to what the agent runs: every value checked, nothing defaulted.

use citadel_sdk::vpn::citadel_vpn::{ClientChoices, OnAgentGone, SendThrough};
use citadel_sdk::vpn::exit_config::parse_cidr;
use std::path::Path;

use super::raw::{
    RawClient, RawFile, RawOnAgentGone, RawPath, RawPeers, RawProfile, RawRecordsChoice,
};
use super::STARTUP_VERSION;
use super::{Account, ClientRole, Peers, Startup, StartupError};
use citadel_internal_service_types::vpn::{VpnPath, VpnProfile, VpnRecordsChoice};

/// Keys an earlier format had: named, with why, rather than refused as unknown.
pub(super) fn retired(file: &toml::Table) -> Result<(), StartupError> {
    /// Section, key, the name said, and why it is gone.
    const RETIRED: [(&str, &str, &str, &str); 2] = [
        (
            "client",
            "hold_limit_secs",
            "client.hold_limit_secs",
            "blocking has no time limit: it lasts until the VPN is back or somebody turns it off; remove hold_limit_secs",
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

/// The most an exit can say.
const MOST_DAYS: u16 = 365;

fn absolute(key: &'static str, path: &Path) -> Result<(), StartupError> {
    match path.is_absolute() {
        true => Ok(()),
        false => Err(invalid(key, "must be an absolute path")),
    }
}

fn client(raw: RawClient) -> Result<ClientRole, StartupError> {
    absolute("client.helper_socket", &raw.helper_socket)?;
    let send_through = match raw.send_through.as_slice() {
        [] => return Err(invalid("client.send_through", "names nothing to send")),
        [all] if all == "all" => SendThrough::All,
        nets => SendThrough::OnlyNetworks(
            nets.iter()
                .map(|n| parse_cidr(n).map_err(|why| invalid("client.send_through", why)))
                .collect::<Result<_, _>>()?,
        ),
    };
    let on_agent_gone = match raw.on_agent_gone {
        RawOnAgentGone::Hold => OnAgentGone::Hold,
        RawOnAgentGone::Restore => OnAgentGone::Restore,
    };
    let records = match raw.records {
        RawRecordsChoice::ServerSetting => VpnRecordsChoice::ServerSetting,
        RawRecordsChoice::On => VpnRecordsChoice::On,
        RawRecordsChoice::Off => VpnRecordsChoice::Off,
    };
    let days = raw.records_days_agreed;
    let agrees_to_what_it_chose = match records {
        VpnRecordsChoice::ServerSetting => days <= MOST_DAYS,
        VpnRecordsChoice::On => (1..=MOST_DAYS).contains(&days),
        VpnRecordsChoice::Off => days == 0,
    };
    if !agrees_to_what_it_chose {
        return Err(invalid(
            "client.records_days_agreed",
            "is from 0 to 365: 0 with records off, and at least 1 with records on",
        ));
    }
    Ok(ClientRole {
        exit: raw.exit,
        choices: ClientChoices {
            send_through,
            local_network: raw.local_network,
            on_agent_gone,
            accept_overlap: false,
        },
        include_citadel: raw.include_citadel,
        records,
        records_days_agreed: days,
        profile: match raw.profile {
            RawProfile::Balanced => VpnProfile::Balanced,
            RawProfile::MaxThroughput => VpnProfile::MaxThroughput,
        },
        path: match raw.path {
            RawPath::Automatic => VpnPath::Automatic,
            RawPath::DirectOnly => VpnPath::DirectOnly,
        },
        helper_socket: raw.helper_socket,
    })
}

fn peers(raw: RawPeers, is_exit: bool) -> Result<Peers, StartupError> {
    match (raw.accept, raw.workspace) {
        (Some(_), Some(_)) => Err(invalid("peers", "names both accept and workspace")),
        (None, None) => Err(invalid("peers", "names neither accept nor workspace")),
        (Some(accept), None) => Ok(Peers::Named(accept)),
        (None, Some(_)) if !is_exit => Err(invalid(
            "peers.workspace",
            "is the audience of an [exit] only",
        )),
        (None, Some(false)) => Err(invalid("peers.workspace", "takes only true")),
        (None, Some(true)) => Ok(Peers::Workspace),
    }
}

pub(super) fn file(raw: RawFile) -> Result<Startup, StartupError> {
    if raw.version != STARTUP_VERSION {
        return Err(StartupError::Version(raw.version));
    }
    absolute("account.password_file", &raw.account.password_file)?;
    if raw.client.is_none() && raw.exit.is_none() && raw.relay.is_none() {
        return Err(StartupError::NoRole);
    }
    let exit = raw.exit.map(|e| e.check().map_err(StartupError::Exit));
    let exit = exit.transpose()?;
    Ok(Startup {
        account: Account {
            server: raw.account.server,
            username: raw.account.username,
            password_file: raw.account.password_file,
        },
        peers: peers(raw.peers, exit.is_some())?,
        client: raw.client.map(client).transpose()?,
        exit,
        vpn_relay: raw.relay.map(|r| r.vpn_relay),
    })
}
