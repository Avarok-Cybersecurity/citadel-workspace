//! From the file as written to what the agent runs: every value checked, nothing defaulted.

use citadel_sdk::vpn::citadel_vpn::{ClientChoices, OnAgentGone, SendThrough};
use citadel_sdk::vpn::exit_config::parse_cidr;
use std::path::Path;

use super::raw::{RawClient, RawFile, RawOnAgentGone, RawPath, RawProfile};
use super::{Account, ClientRole, Role, Startup, StartupError, STARTUP_VERSION};
use citadel_internal_service_types::vpn::{VpnPath, VpnProfile};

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
    Ok(ClientRole {
        exit: raw.exit,
        choices: ClientChoices {
            send_through,
            local_network: raw.local_network,
            on_agent_gone,
            accept_overlap: false,
        },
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

pub(super) fn file(raw: RawFile) -> Result<Startup, StartupError> {
    if raw.version != STARTUP_VERSION {
        return Err(StartupError::Version(raw.version));
    }
    absolute("account.password_file", &raw.account.password_file)?;
    let role = match (raw.client, raw.exit, &raw.relay) {
        (Some(_), Some(_), _) => return Err(StartupError::Roles("names both [client] and [exit]")),
        (Some(c), None, _) => Role::Client(client(c)?),
        (None, Some(e), _) => Role::Exit(e.check().map_err(StartupError::Exit)?),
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
