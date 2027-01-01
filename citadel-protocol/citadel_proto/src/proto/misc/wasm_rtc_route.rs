//! Which route a connected `RtcPeerConnection` uses, read from its statistics: the types of the
//! selected candidate pair's two candidates (a `relay` one belongs to a TURN server).

use std::io;

use js_sys::Reflect;
use wasm_bindgen::{JsCast, JsValue};
use web_sys::RtcPeerConnection;

use super::wasm_rtc::await_js_promise;
use super::wasm_rtc_host::{ReportedRelay, RtcRoute};
use citadel_wire::udp_traversal::turn_relay::TurnTransport;

fn text(stat: &JsValue, key: &str) -> Option<String> {
    Reflect::get(stat, &key.into()).ok()?.as_string()
}

fn flag(stat: &JsValue, key: &str) -> bool {
    Reflect::get(stat, &key.into()).is_ok_and(|v| v.is_truthy())
}

/// The pair the transport names, or (Firefox names none) the succeeded pair marked selected or
/// nominated.
fn selected_pair(stats: &js_sys::Map) -> Option<JsValue> {
    let mut named = None;
    let mut marked = None;
    stats.for_each(&mut |stat, _| match text(&stat, "type").as_deref() {
        Some("transport") => named = text(&stat, "selectedCandidatePairId").or(named.take()),
        Some("candidate-pair")
            if text(&stat, "state").as_deref() == Some("succeeded")
                && (flag(&stat, "selected") || flag(&stat, "nominated")) =>
        {
            marked = Some(stat)
        }
        _ => {}
    });
    match named {
        Some(id) => Some(stats.get(&id.into())).filter(|pair| pair.is_object()),
        None => marked,
    }
}

async fn selected(pc: &RtcPeerConnection) -> io::Result<(js_sys::Map, JsValue)> {
    let report = await_js_promise(pc.get_stats()).await?;
    let stats: js_sys::Map = report.unchecked_into();
    let pair = selected_pair(&stats)
        .ok_or_else(|| io::Error::other("the statistics name no selected candidate pair"))?;
    Ok((stats, pair))
}

/// The TURN server this end's half of the selected pair was allocated on (`url` and
/// `relayProtocol` of an `RTCIceCandidateStats`; Firefox gives no `url`).
pub(super) async fn relay_of(pc: &RtcPeerConnection) -> io::Result<ReportedRelay> {
    let (stats, pair) = selected(pc).await?;
    let local = text(&pair, "localCandidateId").map(|id| stats.get(&id.into()));
    let own = local
        .filter(|c| text(c, "candidateType").as_deref() == Some("relay"))
        .ok_or_else(|| io::Error::other("this end sends through no relay of its own"))?;
    Ok(ReportedRelay {
        url: text(&own, "url"),
        transport: match text(&own, "relayProtocol").as_deref() {
            Some("udp") => Some(TurnTransport::Udp),
            Some("tcp") => Some(TurnTransport::Tcp),
            Some("tls") => Some(TurnTransport::Tls),
            _ => None,
        },
    })
}

pub(super) async fn route_of(pc: &RtcPeerConnection) -> io::Result<RtcRoute> {
    let (stats, pair) = selected(pc).await?;
    let relayed = |key: &str| -> io::Result<bool> {
        let candidate = text(&pair, key).map(|id| stats.get(&id.into()));
        let kind = candidate.and_then(|c| text(&c, "candidateType"));
        kind.map(|kind| kind == "relay")
            .ok_or_else(|| io::Error::other(format!("the selected pair has no {key}")))
    };
    Ok(
        match (relayed("localCandidateId")?, relayed("remoteCandidateId")?) {
            (false, false) => RtcRoute::Direct,
            (local, remote) => RtcRoute::Relayed {
                both: local && remote,
            },
        },
    )
}
