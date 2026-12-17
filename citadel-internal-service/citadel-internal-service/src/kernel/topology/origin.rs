//! Who handed this end the relay a TURN route runs on, and so who runs it. The agent's relay list
//! for an attempt is exactly two lists merged (`workspace_relays::merge`): the window's, which is
//! Citadel's grant (our VPS relays and Cloudflare), and the workspace's own TURN servers. A relay
//! is attributed by the list that named it, never by its priority: an admin may rank a workspace
//! server with Citadel's relays, and it is still the workspace's.

use citadel_internal_service_types::{IceServer, NodeOperator};
use citadel_sdk::prelude::{RankedPath, TurnRelayIdentity};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RelayOrigin {
    /// Citadel's grant (`GetIceServers`, remembered as the session's `window_relay`).
    Citadel,
    /// The workspace's TURN servers (Workspace settings → Network), from the agent's relay cache.
    Workspace,
}

/// The relays `servers` name (an entry with no usable label names none).
pub(crate) fn named(servers: &[IceServer]) -> Vec<TurnRelayIdentity> {
    servers
        .iter()
        .filter_map(crate::kernel::requests::peer::turn::relay_identity)
        .collect()
}

/// The list that named `relay`; `None` when neither did, or both did alike and the two cannot be
/// told apart.
pub(crate) fn origin_of(
    relay: &TurnRelayIdentity,
    citadel: &[TurnRelayIdentity],
    workspace: &[TurnRelayIdentity],
) -> Option<RelayOrigin> {
    match (citadel.contains(relay), workspace.contains(relay)) {
        (true, false) => Some(RelayOrigin::Citadel),
        (false, true) => Some(RelayOrigin::Workspace),
        _ => None,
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
