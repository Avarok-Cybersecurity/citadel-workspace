//! Whether a native server tells its clients the addresses it listens on, and which (plan 18.3,
//! IPv6 as an upgrade to IPv4): a client reached over one family races, heals onto and moves to
//! the other. Sealed in each connect's SUCCESS by the protocol.
//!
//! Required, with no default: kernel.toml's `[advertise]` says `enabled`, and an enabled server
//! names its `addresses`, the public ones clients dial (a NAT or a forwarded port means they need
//! not be the bind address). A disabled server sends nothing. A hosted server sits behind its
//! host's edge, whose addresses are the host's, so a hosted config that names `[advertise]` is
//! refused.

use citadel_sdk::prelude::NetworkError;
use citadel_types::proto::AdvertisedListeners;
use serde::Deserialize;
use std::net::SocketAddr;

/// `[advertise]` in kernel.toml.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct AdvertiseConfig {
    pub enabled: bool,
    /// `ip:port` each; required when `enabled`, refused when not.
    pub addresses: Option<Vec<String>>,
}

/// A native server's advertisement: `None` when `[advertise]` disables it.
pub fn native_advertised_listeners(
    configured: Option<&AdvertiseConfig>,
) -> Result<Option<AdvertisedListeners>, NetworkError> {
    let configured = configured.ok_or_else(|| {
        NetworkError::msg(
            "[advertise] must be set in kernel.toml: `enabled = false`, or `enabled = true` with \
             the `addresses` clients reach this server at (there is no default)",
        )
    })?;
    match (configured.enabled, configured.addresses.as_deref()) {
        (false, None) => Ok(None),
        (false, Some(_)) => Err(NetworkError::msg(
            "[advertise] names addresses but is not enabled: enable it, or remove them",
        )),
        (true, None) | (true, Some([])) => Err(NetworkError::msg(
            "[advertise] is enabled but names no addresses: list the `ip:port` clients reach \
             this server at",
        )),
        (true, Some(addresses)) => parsed(addresses).map(Some),
    }
}

fn parsed(addresses: &[String]) -> Result<AdvertisedListeners, NetworkError> {
    let addrs = addresses
        .iter()
        .map(|text| {
            text.parse::<SocketAddr>().map_err(|e| {
                NetworkError::msg(format!("[advertise] address {text:?} is not ip:port: {e}"))
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    AdvertisedListeners::new(addrs).map_err(|e| NetworkError::msg(format!("[advertise]: {e}")))
}

/// A hosted server is reached through its host's edge: it advertises no addresses of its own.
pub fn refuse_configured_advertise(
    configured: Option<&AdvertiseConfig>,
) -> Result<(), NetworkError> {
    match configured {
        None => Ok(()),
        Some(_) => Err(NetworkError::msg(
            "[advertise] is a native server's; a hosted server is reached through its host's edge",
        )),
    }
}
