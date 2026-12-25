//! A server's advertised listener addresses (plan 18.3), between the two ends of a connect: the
//! server seals them in its SUCCESS to a client at or after `LISTENER_ADVERT_SINCE`, and the
//! client takes them only from a server at it. Both rules are here, apart from the packet, so
//! each end's half is tested on its own.

use crate::constants::{protocol_version_at_least, LISTENER_ADVERT_SINCE};
use citadel_types::proto::AdvertisedListeners;
#[cfg(not(target_family = "wasm"))]
use std::net::SocketAddr;

/// What a server sends a client at `client_version`: its advertisement, or nothing to a client
/// older than the gate or from a server that advertises nothing.
pub(crate) fn advert_for(
    client_version: Option<u32>,
    advertised: Option<&AdvertisedListeners>,
) -> Option<AdvertisedListeners> {
    advertised
        .filter(|_| protocol_version_at_least(client_version, LISTENER_ADVERT_SINCE))
        .cloned()
}

/// What a client takes from a server at `server_version`: what it sent, only if the server is at
/// the gate (an older one could not have meant it).
pub(crate) fn taken(
    server_version: Option<u32>,
    sent: Option<AdvertisedListeners>,
) -> Option<AdvertisedListeners> {
    sent.filter(|_| protocol_version_at_least(server_version, LISTENER_ADVERT_SINCE))
}

/// The addresses a bare-address dial races: the server's own `addr` first, then each advertised
/// one it is not already, so a race never dials one address twice. The race orders the families.
#[cfg(not(target_family = "wasm"))]
pub(crate) fn dial_set(addr: SocketAddr, advertised: &[SocketAddr]) -> Vec<SocketAddr> {
    let mut set = vec![addr];
    set.extend(advertised.iter().filter(|other| **other != addr));
    set
}

#[cfg(test)]
#[path = "listener_advert_tests.rs"]
mod tests;
