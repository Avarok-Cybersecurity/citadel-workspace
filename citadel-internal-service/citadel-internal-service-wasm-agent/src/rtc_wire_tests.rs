use super::*;
use serde_json::json;

#[test]
fn requests_have_the_shapes_the_page_reads() {
    let create = ToPage::Create {
        peer: 1,
        ice_servers: vec![WireIceServer {
            urls: vec!["stun:127.0.0.1:25530".into()],
            username: None,
            credential: None,
        }],
        relay_only: true,
        role: WireRole::Initiator,
        unreliable: false,
        gather_deadline_ms: 10_000,
        round_trips: true,
    };
    assert_eq!(
        serde_json::to_value(create).unwrap(),
        json!({"op": "create", "peer": 1, "role": "initiator", "unreliable": false, "relay_only": true,
               "gather_deadline_ms": 10_000, "round_trips": true,
               "ice_servers": [{"urls": ["stun:127.0.0.1:25530"], "username": null, "credential": null}]})
    );
    let open = ToPage::Open {
        id: 7,
        peer: 1,
        channel: WireChannel::Unreliable,
    };
    assert_eq!(
        serde_json::to_value(open).unwrap(),
        json!({"op": "open", "id": 7, "peer": 1, "channel": "unreliable"})
    );
    assert_eq!(
        serde_json::to_value(ToPage::CloseChannel {
            peer: 2,
            channel: WireChannel::Reliable
        })
        .unwrap(),
        json!({"op": "close_channel", "peer": 2, "channel": "reliable"})
    );
}

#[test]
fn a_reply_carries_an_error_or_a_description() {
    let ok: FromPage = serde_json::from_value(json!({"kind": "reply", "id": 3, "error": null,
        "description": {"sdp": "v=0", "ice_candidates": [
            {"candidate": "candidate:1", "sdp_mid": "0", "sdp_mline_index": 0}]}, "route": null}))
    .unwrap();
    let FromPage::Reply {
        id: 3,
        error: None,
        failure: None,
        description: Some(description),
        route: None,
        relay: None,
    } = ok
    else {
        panic!("{ok:?}")
    };
    assert_eq!(description.ice_candidates[0].sdp_mline_index, Some(0));

    let failed: FromPage = serde_json::from_value(
        json!({"kind": "reply", "id": 4, "error": "no RTCPeerConnection", "failure": null, "description": null, "route": null}),
    )
    .unwrap();
    assert!(matches!(
        failed,
        FromPage::Reply {
            id: 4,
            error: Some(_),
            ..
        }
    ));
}

#[test]
fn a_reply_names_a_gathering_that_found_no_candidate() {
    let failed: FromPage = serde_json::from_value(json!({"kind": "reply", "id": 4,
        "error": "no ICE candidate was gathered within 10000 ms",
        "failure": {"no_ice_candidates": {"deadline_ms": 10_000}}, "description": null, "route": null}))
    .unwrap();
    let FromPage::Reply { failure, .. } = failed else {
        panic!("{failed:?}")
    };
    assert_eq!(
        failure,
        Some(WireFailure::NoIceCandidates {
            deadline_ms: 10_000
        })
    );
    for bad in [
        json!({"no_ice_candidates": {}}),
        json!({"no_ice_candidates": {"deadline_ms": 1, "extra": 1}}),
        json!("something_else"),
    ] {
        let reply = json!({"kind": "reply", "id": 4, "error": "x", "failure": bad,
            "description": null, "route": null});
        assert!(serde_json::from_value::<FromPage>(reply).is_err(), "{bad}");
    }
}

#[test]
fn a_route_is_asked_for_and_answered() {
    assert_eq!(
        serde_json::to_value(ToPage::Route {
            id: 5,
            peer: 2,
            with_relay: true
        })
        .unwrap(),
        json!({"op": "route", "id": 5, "peer": 2, "with_relay": true})
    );
    for (wire, route) in [
        ("direct", WireRoute::Direct),
        ("relayed", WireRoute::Relayed),
        ("relayed_both", WireRoute::RelayedBoth),
    ] {
        let reply: FromPage = serde_json::from_value(
            json!({"kind": "reply", "id": 5, "error": null, "failure": null, "description": null, "route": wire}),
        )
        .unwrap();
        assert!(matches!(reply, FromPage::Reply { route: Some(r), .. } if r == route));
    }
}

#[test]
fn channel_events_parse() {
    let sent: FromPage = serde_json::from_value(json!({"kind": "sent", "peer": 9})).unwrap();
    assert_eq!(sent, FromPage::Sent { peer: 9 });
    let took: FromPage =
        serde_json::from_value(json!({"kind": "round_trip", "peer": 9, "millis": 42})).unwrap();
    assert_eq!(
        took,
        FromPage::RoundTrip {
            peer: 9,
            millis: 42
        }
    );
    let closed: FromPage =
        serde_json::from_value(json!({"kind": "closed", "peer": 9, "channel": "reliable"}))
            .unwrap();
    assert_eq!(
        closed,
        FromPage::Closed {
            peer: 9,
            channel: WireChannel::Reliable
        }
    );
}

#[test]
fn anything_else_from_the_page_is_refused() {
    for bad in [
        json!({"kind": "reply", "id": "3", "error": null, "failure": null, "description": null, "route": null}),
        json!({"kind": "closed", "peer": 9, "channel": "sideways"}),
        json!({"kind": "opened", "peer": 9}),
        json!({"kind": "reply", "id": 3, "error": null, "failure": null, "description": null, "route": null, "extra": 1}),
    ] {
        assert!(
            serde_json::from_value::<FromPage>(bad.clone()).is_err(),
            "{bad}"
        );
    }
}

/// The page of an agent from before the question answers with the route alone (as above).
#[test]
fn a_relay_is_reported_beside_the_route_with_what_the_browser_knows_of_it() {
    let answered = |relay: serde_json::Value| -> FromPage {
        serde_json::from_value(
            json!({"kind": "reply", "id": 5, "error": null, "failure": null,
            "description": null, "route": "relayed", "relay": relay}),
        )
        .unwrap()
    };
    let said = |reply| match reply {
        FromPage::Reply { relay, .. } => relay,
        other => panic!("{other:?}"),
    };
    let chrome = json!({"url": "turns:r.example:443?transport=tcp", "transport": "tls"});
    assert_eq!(
        said(answered(chrome)),
        Some(WireRelay {
            url: Some("turns:r.example:443?transport=tcp".into()),
            transport: Some(WireTurnTransport::Tls),
        })
    );
    let firefox = said(answered(json!({"url": null, "transport": "udp"}))).unwrap();
    assert_eq!(
        (firefox.url, firefox.transport),
        (None, Some(WireTurnTransport::Udp))
    );
    assert_eq!(said(answered(json!(null))), None);
}
