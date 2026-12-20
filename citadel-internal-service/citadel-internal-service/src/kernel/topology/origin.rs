//! Who handed this end the relay a TURN route runs on, and so who runs it. The agent's relay list
//! for an attempt is exactly two lists merged (`workspace_relays::merge`): the window's, which is
//! Citadel's grant (our VPS relays and Cloudflare), and the workspace's own TURN servers. A relay
//! is attributed by the list that named it, never by its priority: an admin may rank a workspace
//! server with Citadel's relays, and it is still the workspace's. Where it is (its country and
//! address) is read from that list's entries too, and only from them.

use citadel_internal_service_types::{IceServer, NodeOperator};
use citadel_sdk::prelude::{RankedPath, TurnRelayIdentity, TurnUrl};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RelayOrigin {
    /// Citadel's grant (`GetIceServers`, remembered as the session's `window_relay`).
    Citadel,
    /// The workspace's TURN servers (Workspace settings → Network), from the agent's relay cache.
    Workspace,
}

/// Where a relay is, as its list's entries say: their declared country, and the host of their
/// TURN URL (a name or an IP). Each is `None` unless every entry naming the relay agrees on it.
/// `ips` is never a list's: the shell resolves `address` (`RelayIpCache::placed`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RelayPlace {
    pub(crate) country: Option<String>,
    pub(crate) address: Option<String>,
    pub(crate) ips: Option<Vec<String>>,
}

impl RelayPlace {
    pub(crate) const UNKNOWN: Self = Self {
        country: None,
        address: None,
        ips: None,
    };
}

/// A relay a list names, and where that list's entry says it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Listed {
    pub(crate) relay: TurnRelayIdentity,
    pub(crate) place: RelayPlace,
    /// The class a route on it races in, by the entry's priority (`RankedPath::of_turn_relay`).
    pub(crate) class: RankedPath,
}

/// The relays `servers` name (an entry with no usable label names none), one per entry.
pub(crate) fn named(servers: &[IceServer]) -> Vec<Listed> {
    servers
        .iter()
        .filter_map(|ice| {
            let relay = crate::kernel::requests::peer::turn::relay_identity(ice)?;
            let address = ice.urls.first().and_then(|u| u.parse::<TurnUrl>().ok());
            let place = RelayPlace {
                country: ice.country.clone(),
                address: address.map(|u| u.host),
                ips: None,
            };
            Some(Listed {
                relay,
                place,
                class: RankedPath::of_turn_relay(ice.priority),
            })
        })
        .collect()
}

fn names(list: &[Listed], relay: &TurnRelayIdentity) -> bool {
    list.iter().any(|l| &l.relay == relay)
}

/// The list that named `relay`; `None` when neither did, or both did alike and the two cannot be
/// told apart.
pub(crate) fn origin_of(
    relay: &TurnRelayIdentity,
    citadel: &[Listed],
    workspace: &[Listed],
) -> Option<RelayOrigin> {
    match (names(citadel, relay), names(workspace, relay)) {
        (true, false) => Some(RelayOrigin::Citadel),
        (false, true) => Some(RelayOrigin::Workspace),
        _ => None,
    }
}

/// Where the relay a route runs on is, read from the list that named it; unknown when no list
/// did, or both did alike.
pub(crate) fn located(
    relay: Option<&TurnRelayIdentity>,
    citadel: &[Listed],
    workspace: &[Listed],
) -> RelayPlace {
    let Some(relay) = relay else {
        return RelayPlace::UNKNOWN;
    };
    match origin_of(relay, citadel, workspace) {
        Some(RelayOrigin::Citadel) => place_of(relay, citadel),
        Some(RelayOrigin::Workspace) => place_of(relay, workspace),
        None => RelayPlace::UNKNOWN,
    }
}

/// Where `relay` is, from the entries of `list` that name it. A fact the entries disagree on, or
/// that none gives, is unknown: never one entry's guess for another's relay.
fn place_of(relay: &TurnRelayIdentity, list: &[Listed]) -> RelayPlace {
    let entries: Vec<&RelayPlace> = list
        .iter()
        .filter(|l| &l.relay == relay)
        .map(|l| &l.place)
        .collect();
    let agreed = |fact: fn(&RelayPlace) -> &Option<String>| {
        let first = fact(entries.first()?).clone()?;
        entries
            .iter()
            .all(|p| fact(p).as_deref() == Some(first.as_str()))
            .then_some(first)
    };
    RelayPlace {
        country: agreed(|p| &p.country),
        address: agreed(|p| &p.address),
        ips: None,
    }
}

/// Who runs a relay of `origin` that a route of `class` crosses. Within Citadel's list the class
/// tells ours from Cloudflare's: both are Citadel's entries, ranked by Citadel (ours 0, Cloudflare
/// 10). A relay of no known origin is claimed for nobody.
pub(crate) fn operator(origin: Option<RelayOrigin>, class: RankedPath) -> Option<NodeOperator> {
    match origin? {
        RelayOrigin::Workspace => Some(NodeOperator::WorkspaceHost),
        RelayOrigin::Citadel => Some(match class {
            RankedPath::OwnedRelay => NodeOperator::Avarok,
            _ => NodeOperator::ThirdParty,
        }),
    }
}
