//! The route codec asks the workspace protocol's question and reads only its answer, trust and
//! all; every other frame is unrelated, and so forwarded to the windows.

use crate::web_transport_route::WebTransportRouteCodecJson;
use citadel_internal_service::kernel::web_transport::{
    RouteSignal, WebTransportRouteCodec, WebTransportTrust,
};
use citadel_workspace_types::web_transport_route::{self as wire};
use citadel_workspace_types::workspace_turn::{WorkspaceTurnRequest, WorkspaceTurnResponse};
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};

fn frame(response: WorkspaceTurnResponse) -> Vec<u8> {
    let response = WorkspaceProtocolResponse::WorkspaceTurn(response);
    serde_json::to_vec(&WorkspaceProtocolPayload::Response(Box::new(response))).unwrap()
}

fn offered(trust: wire::WebTransportTrust) -> wire::WebTransportRoute {
    wire::WebTransportRoute {
        relay_id: "turn1".into(),
        relay_host: "turn1.avarok.net".into(),
        url: "https://turn1.wt.avarok.net/t/acme".into(),
        probe_url: "https://turn1.wt.avarok.net/probe".into(),
        trust,
        label: "Avarok relay 1".into(),
        region: "US East".into(),
        country: "US".into(),
    }
}

#[test]
fn the_question_is_the_workspace_protocols() {
    let bytes = WebTransportRouteCodecJson.route_query(41).unwrap();
    let parsed: WorkspaceProtocolPayload = serde_json::from_slice(&bytes).unwrap();
    let WorkspaceProtocolPayload::Request(WorkspaceProtocolRequest::WorkspaceTurn(
        WorkspaceTurnRequest::WebTransportRoute { tag },
    )) = parsed
    else {
        panic!("not the route question: {parsed:?}");
    };
    assert_eq!(tag, 41);
}

#[test]
fn an_answer_is_read_whole_with_its_trust() {
    let hashes = wire::WebTransportTrust::CertificateHashes {
        sha256: vec!["AAAA".into()],
    };
    let signal =
        WebTransportRouteCodecJson.classify(&frame(WorkspaceTurnResponse::WebTransportRoute {
            tag: 9,
            route: Some(offered(hashes)),
            reason: None,
        }));
    let RouteSignal::Answer {
        tag,
        route: Some(route),
        reason: None,
    } = signal
    else {
        panic!("not read whole: {signal:?}");
    };
    assert_eq!((tag, route.relay_host.as_str()), (9, "turn1.avarok.net"));
    assert_eq!(
        route.trust,
        WebTransportTrust::CertificateHashes(vec!["AAAA".into()])
    );
    let webpki =
        WebTransportRouteCodecJson.classify(&frame(WorkspaceTurnResponse::WebTransportRoute {
            tag: 2,
            route: Some(offered(wire::WebTransportTrust::WebPki)),
            reason: None,
        }));
    assert!(
        matches!(webpki, RouteSignal::Answer { route: Some(r), .. } if r.trust == WebTransportTrust::WebPki)
    );
}

#[test]
fn a_refusal_is_an_answer_and_other_frames_are_unrelated() {
    let refused =
        WebTransportRouteCodecJson.classify(&frame(WorkspaceTurnResponse::WebTransportRoute {
            tag: 3,
            route: None,
            reason: Some("WebTransport routes are for members of this workspace".into()),
        }));
    assert!(matches!(
        refused,
        RouteSignal::Answer {
            tag: 3,
            route: None,
            reason: Some(_)
        }
    ));
    let relays = frame(WorkspaceTurnResponse::Relays {
        tag: 3,
        grant: None,
        reason: None,
        refusal: None,
    });
    assert_eq!(
        WebTransportRouteCodecJson.classify(&relays),
        RouteSignal::Unrelated
    );
    // A message that merely mentions the key is not mistaken for an answer.
    assert_eq!(
        WebTransportRouteCodecJson.classify(br#"{"text":"\"WebTransportRoute\""}"#),
        RouteSignal::Unrelated
    );
}
