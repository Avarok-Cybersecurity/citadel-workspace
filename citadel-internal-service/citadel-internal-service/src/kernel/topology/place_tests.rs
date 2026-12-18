//! Where a relay is (its country and address) is read from the entry of the list that named it,
//! and from nothing else: no lookup, no guess, and nothing on a peer or on this device.

use super::super::{graph, peer};
use crate::kernel::topology::origin::{located, named, Listed, RelayOrigin, RelayPlace};
use citadel_internal_service_types::{IceServer, NodeKind};
use citadel_sdk::prelude::{RankedPath, TurnRelayIdentity};

fn relay(label: &str) -> TurnRelayIdentity {
    TurnRelayIdentity::new(label, Some("us-east".into())).unwrap()
}

fn entry(label: &str, country: Option<&str>, url: &str) -> IceServer {
    IceServer {
        urls: vec![url.into()],
        username: Some("u".into()),
        credential: Some("c".into()),
        label: Some(label.into()),
        region: Some("us-east".into()),
        priority: Some(0),
        country: country.map(Into::into),
    }
}

/// `label`'s entry, read by the production `named`.
pub(super) fn listed(label: &str, country: Option<&str>, url: &str) -> Listed {
    named(&[entry(label, country, url)]).remove(0)
}

fn place(country: Option<&str>, address: Option<&str>) -> RelayPlace {
    RelayPlace {
        country: country.map(Into::into),
        address: address.map(Into::into),
    }
}

#[test]
fn a_relay_is_where_the_list_that_named_it_says() {
    let citadel = named(&[
        entry(
            "Avarok relay 1",
            Some("US"),
            "turns:turn1.example.net:443?transport=tcp",
        ),
        entry(
            "Avarok relay 1",
            Some("US"),
            "turn:turn1.example.net:3478?transport=udp",
        ),
        entry(
            "Cloudflare (nearest)",
            None,
            "turns:turn.cloudflare.example:443?transport=tcp",
        ),
    ]);
    let workspace = named(&[entry("Office TURN", Some("DE"), "turn:[2001:db8::7]:3478")]);
    let at = |label: &str| located(Some(&relay(label)), &citadel, &workspace);
    assert_eq!(
        at("Avarok relay 1"),
        place(Some("US"), Some("turn1.example.net"))
    );
    assert_eq!(at("Office TURN"), place(Some("DE"), Some("2001:db8::7")));
    // Anycast: an address, and no country, since its entry declares none.
    let cloudflare = place(None, Some("turn.cloudflare.example"));
    assert_eq!(at("Cloudflare (nearest)"), cloudflare);
    // Named by no list, or by none at all: nothing is known of where it is.
    assert_eq!(at("Someone's relay"), RelayPlace::UNKNOWN);
    assert_eq!(located(None, &citadel, &workspace), RelayPlace::UNKNOWN);
}

/// Two entries naming one relay that disagree leave that fact unknown: one entry's country is
/// never shown for another's server.
#[test]
fn entries_that_disagree_give_no_answer() {
    let citadel = named(&[
        entry("Avarok relay 1", Some("US"), "turn:a.example.net:3478"),
        entry("Avarok relay 1", Some("CA"), "turn:a.example.net:3478"),
    ]);
    let at = located(Some(&relay("Avarok relay 1")), &citadel, &[]);
    assert_eq!(at, place(None, Some("a.example.net")));
}

/// The relay node carries its place; a peer and this device never carry a country or an address.
#[test]
fn only_the_relay_node_carries_a_country_and_an_address() {
    let mut view = peer(7, RankedPath::OwnedRelay, Some("Avarok relay 1"));
    view.relay_origin = Some(RelayOrigin::Citadel);
    view.relay_place = place(Some("US"), Some("203.0.113.7"));
    let built = graph(vec![view, peer(8, RankedPath::Direct, None)]);
    let t = &built.topology;
    let relay = t
        .nodes
        .iter()
        .find(|n| n.metadata.kind == NodeKind::TurnRelay)
        .unwrap();
    let got = (
        relay.metadata.country.as_deref(),
        relay.metadata.relay_address.as_deref(),
    );
    assert_eq!(got, (Some("US"), Some("203.0.113.7")));
    let others = std::iter::once(&t.my_node)
        .chain(&t.nodes)
        .filter(|n| n.point != relay.point);
    for n in others {
        assert_eq!(
            (&n.metadata.country, &n.metadata.relay_address),
            (&None, &None),
            "{n:?}"
        );
    }
}
