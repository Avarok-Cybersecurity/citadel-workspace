//! Who runs a relay is read from where its entry came from, never from its priority: a workspace
//! TURN server an admin ranks "before Citadel" races in the owned-relay class, and is still the
//! workspace's, not Avarok's.

use super::{graph, peer};
use crate::kernel::topology::origin::{origin_of, Listed, RelayOrigin};
use citadel_internal_service_types::{NodeKind, NodeOperator};
use citadel_sdk::prelude::{RankedPath, TurnRelayIdentity};

#[path = "place_tests.rs"]
mod place;

fn named(label: &str) -> TurnRelayIdentity {
    TurnRelayIdentity::new(label, Some("us-east".into())).unwrap()
}

/// `label`'s entry in a list, as the agent reads one off an `IceServer`.
fn listed(label: &str) -> Listed {
    place::listed(label, None, "turn:relay.example:3478")
}

fn operator_of(
    relay: &str,
    class: RankedPath,
    origin: Option<RelayOrigin>,
) -> Option<NodeOperator> {
    let mut view = peer(7, class, Some(relay));
    view.relay_origin = origin;
    let built = graph(vec![view]);
    let node = built
        .topology
        .nodes
        .iter()
        .find(|n| n.metadata.kind == NodeKind::TurnRelay)
        .expect("a relay node");
    node.metadata.operator
}

#[test]
fn an_admins_relay_ranked_before_citadel_is_the_workspaces_not_avaroks() {
    let class = RankedPath::OwnedRelay;
    let workspace = Some(RelayOrigin::Workspace);
    assert_eq!(
        operator_of("Office TURN", class, workspace),
        Some(NodeOperator::WorkspaceHost)
    );
    // Controls: Citadel's own relays keep their attribution, by class within Citadel's list.
    let citadel = Some(RelayOrigin::Citadel);
    assert_eq!(
        operator_of("Avarok relay 1", class, citadel),
        Some(NodeOperator::Avarok)
    );
    let cf = RankedPath::CloudflareTurn;
    assert_eq!(
        operator_of("Cloudflare (nearest)", cf, citadel),
        Some(NodeOperator::ThirdParty)
    );
    // A relay whose origin is not known is attributed to nobody, whatever its class.
    assert_eq!(operator_of("Someone's relay", class, None), None);
}

#[test]
fn origin_is_the_list_that_named_the_relay() {
    let citadel = [listed("Avarok relay 1")];
    let workspace = [listed("Office TURN")];
    let of = |label: &str| origin_of(&named(label), &citadel, &workspace);
    assert_eq!(of("Office TURN"), Some(RelayOrigin::Workspace));
    assert_eq!(of("Avarok relay 1"), Some(RelayOrigin::Citadel));
    assert_eq!(of("Unlisted"), None);
    // Named alike in both lists: it cannot be told apart, so it is claimed for neither.
    let both = [listed("Avarok relay 1")];
    assert_eq!(origin_of(&named("Avarok relay 1"), &citadel, &both), None);
    // Same label, other region: another relay.
    let elsewhere = TurnRelayIdentity::new("Office TURN", Some("eu".into())).unwrap();
    assert_eq!(origin_of(&elsewhere, &citadel, &workspace), None);
}
