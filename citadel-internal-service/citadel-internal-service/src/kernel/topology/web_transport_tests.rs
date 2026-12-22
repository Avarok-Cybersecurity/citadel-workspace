//! The WebTransport edge on the view: the relay's node carries the capability and its state, the
//! path through it is drawn with its measured figures, and nothing but the relay's names appears.

use super::super::origin::named;
use super::super::standby::granted;
use super::fixtures::all_edges;
use super::*;
use crate::kernel::web_transport::{Measured, StandbyView, WebTransportRoute, WebTransportTrust};
use citadel_internal_service_types::{
    EdgePathKind, EdgeState, IceServer, UsageClass, WebTransportCapability, WebTransportState,
};

fn route() -> WebTransportRoute {
    WebTransportRoute {
        relay_id: "turn1".into(),
        relay_host: "turn1.avarok.net".into(),
        url: "https://turn1.wt.avarok.net/t/acme".into(),
        probe_url: "https://turn1.wt.avarok.net/probe".into(),
        trust: WebTransportTrust::WebPki,
        label: "Avarok relay 1".into(),
        region: "US East".into(),
        country: "US".into(),
    }
}

fn view(state: WebTransportState) -> StandbyView {
    let measured = (state == WebTransportState::Standby).then_some(Measured {
        dial_ms: 90.0,
        rtt_ms: 21.0,
        loss_pct: Some(0.0),
        samples: 5,
    });
    let failure = (state == WebTransportState::Unreachable).then(|| "Dial: UDP blocked".into());
    StandbyView {
        route: route(),
        state,
        measured,
        failure,
    }
}

fn graph(view: Option<StandbyView>, granted_relay: bool) -> Built {
    let turn1 = IceServer {
        urls: vec!["turn:turn1.avarok.net:3478?transport=udp".into()],
        username: Some("u".into()),
        credential: Some("c".into()),
        label: Some("Avarok relay 1".into()),
        region: Some("US East".into()),
        priority: Some(0),
        country: Some("US".into()),
    };
    let citadel = named(if granted_relay {
        std::slice::from_ref(&turn1)
    } else {
        &[]
    });
    build(Snapshot {
        policy: None,
        agent_instance: 7,
        seq: 1,
        timestamp_ms: 0,
        me: MeView {
            cid: 99,
            username: "me".into(),
            platform: Some(NodePlatform::NativeMacos),
            nat: None,
        },
        server: ServerView {
            transport: EdgeTransport::C2sWebSocket,
            web_transport: view,
        },
        peers: vec![],
        standby: granted(&citadel, &[], &|p| p),
    })
}

fn wt_edges(built: &Built) -> Vec<&citadel_internal_service_types::NetworkEdge<LinkWeight>> {
    all_edges(built)
        .into_iter()
        .filter(|e| e.edge_attributes.transport == EdgeTransport::WebTransport)
        .collect()
}

#[test]
fn a_measured_edge_is_a_standby_path_on_the_relay_that_was_already_drawn() {
    let built = graph(Some(view(WebTransportState::Standby)), true);
    let relays: Vec<_> = built
        .topology
        .nodes
        .iter()
        .filter(|n| n.metadata.kind == NodeKind::TurnRelay)
        .collect();
    assert_eq!(
        relays.len(),
        1,
        "the edge joins the granted relay's node, never a second one"
    );
    assert_eq!(
        relays[0].metadata.web_transport,
        Some(WebTransportCapability {
            state: WebTransportState::Standby
        })
    );
    let wt = wt_edges(&built);
    assert_eq!(wt.len(), 1);
    let e = wt[0];
    assert_eq!((e.from_point, e.to_point), (ME, relays[0].point));
    assert_eq!(e.edge_attributes.state, EdgeState::Standby);
    assert!(
        e.edge_attributes.in_use_by.is_empty(),
        "measured, never carrying the session"
    );
    assert_eq!(
        (e.weight.rtt_ms, e.weight.loss_pct, e.weight.samples),
        (Some(21.0), Some(0.0), 5)
    );
    let onward = all_edges(&built)
        .into_iter()
        .find(|e| {
            e.from_point == relays[0].point && e.edge_attributes.path_kind == EdgePathKind::C2s
        })
        .expect("the relay's own leg to the workspace server");
    assert_eq!(
        onward.edge_attributes.transport,
        EdgeTransport::C2sWebSocket
    );
    // The live connection is still the WebSocket.
    let live = all_edges(&built)
        .into_iter()
        .find(|e| e.from_point == ME && e.edge_attributes.in_use_by.contains(&UsageClass::C2s))
        .unwrap();
    assert_eq!(live.edge_attributes.transport, EdgeTransport::C2sWebSocket);
}

#[test]
fn an_offered_relay_no_list_granted_is_drawn_with_its_own_names() {
    let built = graph(Some(view(WebTransportState::Probing)), false);
    let relay = built
        .topology
        .nodes
        .iter()
        .find(|n| n.metadata.kind == NodeKind::TurnRelay)
        .unwrap();
    let m = &relay.metadata;
    assert_eq!(
        (
            m.label.as_str(),
            m.relay_address.as_deref(),
            m.country.as_deref()
        ),
        ("Avarok relay 1", Some("turn1.avarok.net"), Some("US"))
    );
    assert_eq!(
        wt_edges(&built)[0].edge_attributes.state,
        EdgeState::Candidate
    );
}

#[test]
fn an_unreachable_edge_says_why_and_no_offer_draws_nothing() {
    let built = graph(Some(view(WebTransportState::Unreachable)), true);
    let e = wt_edges(&built)[0];
    assert_eq!(e.edge_attributes.state, EdgeState::Failed);
    assert_eq!(
        e.edge_attributes.failure.as_deref(),
        Some("Dial: UDP blocked")
    );
    assert_eq!(e.weight.rtt_ms, None);

    let none = graph(None, true);
    assert!(wt_edges(&none).is_empty());
    assert!(none
        .topology
        .nodes
        .iter()
        .all(|n| n.metadata.web_transport.is_none()));
}

/// Only a relay names an address, in its `relay_address`: the edge's URLs, its tenant path and
/// its own host never reach the view.
#[test]
fn only_the_relays_address_reaches_the_wire() {
    let built = graph(Some(view(WebTransportState::Standby)), false);
    let json = serde_json::to_string(&built.topology).unwrap();
    assert!(
        json.contains("\"relay_address\":\"turn1.avarok.net\""),
        "{json}"
    );
    assert!(
        !json.contains("wt.avarok.net") && !json.contains("/t/acme"),
        "{json}"
    );
}

#[test]
fn the_native_agent_names_a_hosted_tenants_websocket() {
    use super::super::facts::c2s_transport;
    let native = !cfg!(target_arch = "wasm32");
    if native {
        assert_eq!(
            c2s_transport("wss://acme.work.avarok.net/"),
            EdgeTransport::C2sWebSocket
        );
        assert_eq!(c2s_transport("203.0.113.9:25021"), EdgeTransport::C2sTcp);
    }
}

#[test]
fn once_moved_onto_it_the_edge_carries_the_session_and_the_websocket_stands_by() {
    let built = graph(Some(view(WebTransportState::Active)), true);
    let server = all_edges(&built)
        .into_iter()
        .find(|e| e.from_point == ME && e.edge_attributes.transport == EdgeTransport::C2sWebSocket)
        .expect("the WebSocket is still drawn");
    assert_eq!(server.edge_attributes.state, EdgeState::Standby);
    assert!(server.edge_attributes.in_use_by.is_empty(), "{server:?}");
    let wt = wt_edges(&built);
    assert_eq!(wt.len(), 1);
    assert_eq!(wt[0].edge_attributes.state, EdgeState::Active);
    assert!(wt[0].edge_attributes.in_use_by.contains(&UsageClass::C2s));
    let onward = all_edges(&built)
        .into_iter()
        .find(|e| {
            e.from_point == wt[0].to_point && e.edge_attributes.path_kind == EdgePathKind::C2s
        })
        .unwrap();
    assert_eq!(onward.edge_attributes.state, EdgeState::Active);
    assert_eq!(
        onward.edge_attributes.in_use_by,
        wt[0].edge_attributes.in_use_by
    );
    // Exactly one path from here carries the session.
    let carrying = all_edges(&built)
        .into_iter()
        .filter(|e| e.from_point == ME && e.edge_attributes.in_use_by.contains(&UsageClass::C2s))
        .count();
    assert_eq!(carrying, 1);
}
