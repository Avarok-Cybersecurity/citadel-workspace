//! WebRTC connection helpers for WASM P2P, over this realm's `RtcPeerConnection`. Only the page
//! host (`wasm_rtc_page.rs`) and the serverless flow call them; the hole punch goes through an
//! `RtcHost` (`wasm_rtc_host.rs`).
//!
//! Provides functions to create `RtcPeerConnection`s with ICE configuration,
//! manage SDP offer/answer exchange, and wait for DataChannel readiness.
//!
//! All async operations use callback+oneshot patterns (no `wasm_bindgen_futures`
//! dependency) to match the existing WASM transport style.
#![allow(unsafe_code)]

use std::io;
use std::sync::Arc;
use std::time::Duration;

use citadel_io::tokio::sync::oneshot;
use wasm_bindgen::closure::Closure;
use wasm_bindgen::JsCast;
use wasm_bindgen::JsValue;
use web_sys::{
    RtcConfiguration, RtcDataChannel, RtcDataChannelInit, RtcIceCandidate, RtcIceCandidateInit,
    RtcIceServer, RtcIceTransportPolicy, RtcPeerConnection, RtcPeerConnectionIceEvent,
    RtcSessionDescriptionInit,
};

use citadel_wire::udp_traversal::webrtc_types::{
    RELIABLE_DATACHANNEL_LABEL, UDP_DATACHANNEL_ID, UDP_DATACHANNEL_LABEL,
};

use super::rtc_candidates::add_each;
use super::wasm_io::IceServerConfig;
use super::wasm_promise::{settle, DetachOnDrop};
use crate::proto::peer::peer_crypt::IceCandidateData;
use crate::proto::peer::webrtc_path::gather::{next_step, Found, GatherStep};
use citadel_io::time::Instant;

// ── Helpers ─────────────────────────────────────────────────────────

/// Await a JS `Promise`, its rejection as an `io::Error`.
pub(super) async fn await_js_promise(promise: js_sys::Promise) -> io::Result<JsValue> {
    settle(promise).await.map_err(js_err)
}

pub(super) fn js_err(e: JsValue) -> io::Error {
    io::Error::other(format!("{e:?}"))
}

// ── Public API ──────────────────────────────────────────────────────

/// Create an `RtcPeerConnection` configured with the given ICE servers; `relay_only` gathers
/// relayed candidates alone.
pub fn create_peer_connection(
    ice_servers: &[IceServerConfig],
    relay_only: bool,
) -> io::Result<RtcPeerConnection> {
    let config = RtcConfiguration::new();
    let servers = js_sys::Array::new();

    for srv in ice_servers {
        let ice_server = RtcIceServer::new();
        let urls = js_sys::Array::new();
        for url in &srv.urls {
            urls.push(&JsValue::from_str(url));
        }
        ice_server.set_urls(&urls);
        if let Some(ref user) = srv.username {
            ice_server.set_username(user);
        }
        if let Some(ref cred) = srv.credential {
            ice_server.set_credential(cred);
        }
        servers.push(&ice_server);
    }
    config.set_ice_servers(&servers);
    config.set_ice_transport_policy(match relay_only {
        true => RtcIceTransportPolicy::Relay,
        false => RtcIceTransportPolicy::All,
    });

    RtcPeerConnection::new_with_configuration(&config).map_err(js_err)
}

/// Create an ordered, reliable DataChannel (TCP-like semantics).
pub fn create_reliable_data_channel(pc: &RtcPeerConnection) -> RtcDataChannel {
    let init = RtcDataChannelInit::new();
    init.set_ordered(true);
    pc.create_data_channel_with_data_channel_dict(RELIABLE_DATACHANNEL_LABEL, &init)
}

/// Create the unordered, zero-retransmit, pre-negotiated DataChannel (datagram semantics).
/// Both peers call this with the same id; no `ondatachannel` event fires for negotiated channels,
/// so it sidesteps the single-shot `wait_for_remote_datachannel` handshake entirely.
pub fn create_unreliable_data_channel(pc: &RtcPeerConnection) -> RtcDataChannel {
    let init = RtcDataChannelInit::new();
    init.set_ordered(false);
    init.set_max_retransmits(0);
    init.set_negotiated(true);
    init.set_id(UDP_DATACHANNEL_ID);
    pc.create_data_channel_with_data_channel_dict(UDP_DATACHANNEL_LABEL, &init)
}

/// Collect ICE candidates until gathering is complete, or until `patience` has passed and there
/// is at least one (`gather.rs`). With none by `deadline` it fails with `NoIceCandidates`.
pub(super) async fn gather_ice_candidates(
    pc: &RtcPeerConnection,
    patience: Duration,
    deadline: Duration,
) -> io::Result<Vec<IceCandidateData>> {
    let candidates = Arc::new(std::sync::Mutex::new(Vec::<IceCandidateData>::new()));
    let (done_tx, done_rx) = oneshot::channel::<()>();
    let done_tx = Arc::new(std::sync::Mutex::new(Some(done_tx)));

    let cands = candidates.clone();
    let tx = done_tx.clone();
    let cb = Closure::wrap(Box::new(move |event: RtcPeerConnectionIceEvent| {
        if let Some(candidate) = event.candidate() {
            cands.lock().unwrap().push(IceCandidateData {
                candidate: candidate.candidate(),
                sdp_mid: candidate.sdp_mid(),
                sdp_mline_index: candidate.sdp_m_line_index(),
            });
        } else {
            // null candidate → gathering complete
            if let Some(tx) = tx.lock().unwrap().take() {
                let _ = tx.send(());
            }
        }
    }) as Box<dyn FnMut(RtcPeerConnectionIceEvent)>);

    let _detach = DetachOnDrop(|| pc.set_onicecandidate(None));
    pc.set_onicecandidate(Some(cb.as_ref().unchecked_ref()));
    let mut complete = std::pin::pin!(done_rx);
    let started = Instant::now();
    loop {
        let found =
            Found::among((candidates.lock().unwrap().iter()).map(|found| found.candidate.as_str()));
        match next_step(started.elapsed(), found, patience, deadline)? {
            GatherStep::Finish => break,
            GatherStep::Wait(wait) => {
                if citadel_io::time::timeout(wait, &mut complete).await.is_ok() {
                    break;
                }
            }
        }
    }

    let result = candidates.lock().unwrap().clone();
    Ok(result)
}

/// Set local description on the peer connection.
pub(super) async fn set_local_description(
    pc: &RtcPeerConnection,
    desc: &RtcSessionDescriptionInit,
) -> io::Result<()> {
    await_js_promise(pc.set_local_description(desc)).await?;
    Ok(())
}

/// Set remote description on the peer connection.
pub(super) async fn set_remote_description(
    pc: &RtcPeerConnection,
    desc: &RtcSessionDescriptionInit,
) -> io::Result<()> {
    await_js_promise(pc.set_remote_description(desc)).await?;
    Ok(())
}

/// Add the peer's ICE candidates to the peer connection. One the browser refuses is skipped and
/// logged by kind, never by address; the rest are still added (`rtc_candidates.rs`).
pub(super) async fn add_ice_candidates(pc: &RtcPeerConnection, candidates: &[IceCandidateData]) {
    let refused = add_each(candidates, |cand| {
        let init = RtcIceCandidateInit::new(&cand.candidate);
        if let Some(ref mid) = cand.sdp_mid {
            init.set_sdp_mid(Some(mid));
        }
        if let Some(idx) = cand.sdp_mline_index {
            init.set_sdp_m_line_index(Some(idx));
        }
        let added = RtcIceCandidate::new(&init)
            .map(|ice| settle(pc.add_ice_candidate_with_opt_rtc_ice_candidate(Some(&ice))));
        async move {
            match added {
                Ok(promise) => promise.await.map(drop).map_err(|e| error_name(&e)),
                Err(e) => Err(error_name(&e)),
            }
        }
    })
    .await;
    if !refused.is_empty() {
        log::warn!(target: "citadel", "[WebRTC P2P] skipped {} of {} remote candidates the browser refused: {}", refused.len(), candidates.len(), refused.join(", "));
    }
}

/// A JS error's `name` (`OperationError`, `TypeError`), never its message, which may hold the
/// candidate.
fn error_name(e: &JsValue) -> String {
    js_sys::Reflect::get(e, &JsValue::from_str("name"))
        .ok()
        .and_then(|name| name.as_string())
        .unwrap_or_else(|| "error".to_string())
}

// ── DataChannel readiness ───────────────────────────────────────────

/// Wait for a DataChannel to reach the `open` state.
pub async fn wait_for_datachannel_open(dc: &RtcDataChannel) -> io::Result<()> {
    if dc.ready_state() == web_sys::RtcDataChannelState::Open {
        return Ok(());
    }

    let (tx, rx) = oneshot::channel::<io::Result<()>>();
    let tx = Arc::new(std::sync::Mutex::new(Some(tx)));

    let tx_ok = tx.clone();
    let onopen = Closure::wrap(Box::new(move |_: web_sys::Event| {
        if let Some(tx) = tx_ok.lock().unwrap().take() {
            let _ = tx.send(Ok(()));
        }
    }) as Box<dyn FnMut(web_sys::Event)>);
    dc.set_onopen(Some(onopen.as_ref().unchecked_ref()));

    let tx_err = tx.clone();
    let onerror = Closure::wrap(Box::new(move |_: web_sys::Event| {
        if let Some(tx) = tx_err.lock().unwrap().take() {
            let _ = tx.send(Err(io::Error::other("DataChannel error during open")));
        }
    }) as Box<dyn FnMut(web_sys::Event)>);
    let _detach = DetachOnDrop(|| {
        dc.set_onopen(None);
        dc.set_onerror(None);
    });
    dc.set_onerror(Some(onerror.as_ref().unchecked_ref()));

    rx.await
        .map_err(|_| io::Error::other("DC open channel dropped"))?
}
