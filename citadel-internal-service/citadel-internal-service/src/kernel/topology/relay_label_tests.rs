//! A label states what is known: how each leg of a relayed route is carried, whose relay it is,
//! and the whole route's figures, each from the route itself.

use super::fixtures::{all_edges, graph, peer};
use super::*;
use crate::kernel::topology::change::shape;

/// A route through a relay: how it is carried, and how this end reaches a relay of its own.
fn relayed(webrtc: bool, own: Option<TurnTransport>, both: bool) -> PeerView {
    let mut view = peer(7, RankedPath::OwnedRelay, own.map(|_| "nyc-1"));
    view.webrtc = webrtc;
    view.relay_transport = own;
    view.status.relayed_both = both;
    view
}

/// Each leg's transport, `None` where the edge says it is not known.
fn legs(view: PeerView) -> [Option<EdgeTransport>; 2] {
    let built = graph(vec![view]);
    let relay = built.routes[&7].hops[0];
    let edges = all_edges(&built);
    [
        edges.iter().find(|e| e.to_point == relay),
        edges.iter().find(|e| e.from_point == relay),
    ]
    .map(|edge| {
        let hop = &edge.unwrap().edge_attributes;
        (hop.transport_known != Some(false)).then_some(hop.transport)
    })
}

/// Found live: every relayed route read "TURN-UDP", a browser's WebRTC route over TLS too.
#[test]
fn each_leg_of_a_relayed_route_is_named_by_what_carries_it() {
    use EdgeTransport::{TurnTcp, TurnUdp, TurnsTls, WebRtcDataChannel};
    for (own, near) in [
        (Some(TurnTransport::Udp), TurnUdp),
        (Some(TurnTransport::Tcp), TurnTcp),
        (Some(TurnTransport::Tls), TurnsTls),
        // Through the peer's relay, or one the browser does not describe: still WebRTC.
        (None, WebRtcDataChannel),
    ] {
        let expected = [Some(near), Some(WebRtcDataChannel)];
        assert_eq!(legs(relayed(true, own, false)), expected, "{own:?}");
    }
    // QUIC: the relay this end allocated on sends the peer UDP; how a peer reaches a relay it
    // allocated on itself, only the peer knows.
    let tls = Some(TurnTransport::Tls);
    assert_eq!(
        legs(relayed(false, tls, false)),
        [Some(TurnsTls), Some(TurnUdp)]
    );
    assert_eq!(legs(relayed(false, tls, true)), [Some(TurnsTls), None]);
    assert_eq!(legs(relayed(false, None, false)), [Some(TurnUdp), None]);
}

#[test]
fn the_peer_carries_the_whole_route_s_figures() {
    let whole = |view: PeerView| {
        let built = graph(vec![view]);
        let mut nodes = built.topology.nodes.into_iter();
        let node = nodes.find(|n| n.metadata.cid == Some(7)).unwrap();
        node.metadata.peer_path.unwrap().measured
    };
    let measured = whole(relayed(true, None, false)).expect("a measured route has figures");
    assert_eq!(measured.rtt_ms, Some(30.0));
    let mut unread = relayed(true, None, false);
    unread.measurement = PathMeasurement::NONE;
    assert_eq!(
        whole(unread),
        None,
        "nothing is stated of an unmeasured route"
    );
}

#[test]
fn the_age_of_the_whole_route_s_figures_is_not_a_new_shape() {
    let a = graph(vec![relayed(true, None, false)]).topology;
    let mut b = a.clone();
    let change = |t: &mut LiveNetworkTopology<LinkWeight>, by: fn(&mut LinkWeight)| {
        let paths = t
            .nodes
            .iter_mut()
            .filter_map(|n| n.metadata.peer_path.as_mut());
        paths.filter_map(|p| p.measured.as_mut()).for_each(by);
    };
    change(&mut b, |w| w.age_ms += 500);
    assert_eq!(shape(&a), shape(&b));
    change(&mut b, |w| w.rtt_ms = Some(99.0));
    assert_ne!(shape(&a), shape(&b));
}
