//! A browser's WebTransport against our post-quantum listener (`citadel_wire::pq_tls`), in each
//! browser engine, each held to what it was measured to do (2026-12-25, Playwright 1.59):
//!
//! - Chromium (147) offers classical groups alone on WebTransport (X25519, P-256, P-384), though
//!   its TCP TLS and plain HTTP/3 offer X25519MLKEM768. Its session is refused, promptly, and a
//!   client with a WebTransport route and its server's WebSocket falls back to the WebSocket as
//!   soon as WebTransport fails, not after its head start, with no datagram channel there (a
//!   browser's WebSocket carries none).
//! - WebKit (26.4) and Firefox (148) offer the hybrid. Their session is admitted, promptly, and
//!   the client's datagram channel rides the session's own datagrams.
//!
//! In WebKit and Firefox the datagram writer comes from `createWritable()` where the duplex has
//! one and from `writable` where it does not, and a path that drops full-size datagrams fails the
//! pre-connect probe, so the session goes on without the channel (`wasm_common/wt_shim.rs`
//! shapes the page's duplex for each).
//!
//! The engine is read from `navigator.userAgent` by the SDK's own `engine_of`; an engine it does
//! not name fails the tests rather than taking either arm. The day Chromium offers the hybrid on
//! WebTransport, its arm fails: the signal that browsers' WebTransport can be turned on for it.
//!
//! The server is `wasm_test_server`; the page pins its certificate by the hash the script reads
//! from it at build time (`CITADEL_WT_CERT_SHA256_HEX`). Run via `ci/wasm-wt-datagram-test.sh`.
#![cfg(all(target_family = "wasm", feature = "localhost-testing"))]

use citadel_sdk::prelude::DatagramCarrier;
use wasm_bindgen_test::*;

wasm_bindgen_test_configure!(run_in_browser);

#[path = "wasm_common/wt_shim.rs"]
mod wt_shim;
use wt_shim::{create_writable_calls, Shim};
#[path = "wasm_common/wt_probe.rs"]
mod wt_probe;
use wt_probe::{
    arm, raw_session, session_channel, shimmed, Arm, ANSWERED_WITHIN, SIGNED_IN_WITHIN,
};

/// Controls: admit X25519 on the test server's WebTransport listener (`pq_tls::SHARED_LISTENER`)
/// and Chromium's session is admitted; drop X25519MLKEM768 from it and WebKit's and Firefox's are
/// refused.
#[wasm_bindgen_test]
async fn a_browser_s_webtransport_is_answered_by_our_post_quantum_listener_as_its_engine_was_measured(
) {
    let arm = arm();
    let (result, took) = raw_session().await;
    if let Err(why) = &result {
        assert!(
            !why.contains("still pending"),
            "neither refused nor admitted within {ANSWERED_WITHIN:?}"
        );
    }
    match (arm, result) {
        (Arm::Refused, Ok(())) => panic!(
            "this browser's WebTransport now offers a post-quantum group of ours and was admitted: \
             browsers' WebTransport can be turned on for it (owner decision of 2026-12-25, PR #564), \
             so update this test and the plan's decision 11 rather than silencing it"
        ),
        (Arm::Admitted, Err(why)) => {
            panic!("this engine offered the hybrid when measured, and was refused now: {why}")
        }
        (Arm::Refused, Err(_)) | (Arm::Admitted, Ok(())) => {}
    }
    assert!(took < ANSWERED_WITHIN.as_millis() as f64, "took {took} ms");
}

/// Controls: make the race wait out the head start after WebTransport fails
/// (`route_race::head_start_race`) and Chromium's session is not up in time; take WebKit and Gecko
/// off `WT_DATAGRAM_ENGINES` and theirs has no datagram channel on the session.
#[wasm_bindgen_test]
async fn a_session_signs_in_at_once_and_its_datagrams_go_as_its_engine_was_measured() {
    let arm = arm();
    let (carrier, took) = session_channel(Shim::None).await;
    assert!(took < SIGNED_IN_WITHIN.as_millis() as f64, "took {took} ms");
    match arm {
        Arm::Refused => assert_eq!(carrier, None, "a datagram channel over the WebSocket"),
        Arm::Admitted => assert_eq!(
            carrier,
            Some((DatagramCarrier::Link, 0)),
            "the channel rides the WebTransport session's datagrams"
        ),
    }
}

/// Control: have `wasm_wt::writable` take `writable` whatever the duplex offers, and the count
/// stays at zero.
#[wasm_bindgen_test]
async fn the_writer_comes_from_create_writable_where_there_is_one() {
    if let Some(carrier) = shimmed(Shim::CountCreateWritable).await {
        assert_eq!(carrier, Some((DatagramCarrier::Link, 0)));
        assert!(
            create_writable_calls() >= 1.0,
            "createWritable was not used"
        );
    }
}

/// Control: have `wasm_wt::writable` call `createWritable` whatever the duplex offers, and the
/// session takes no datagram channel.
#[wasm_bindgen_test]
async fn the_writer_comes_from_writable_where_create_writable_is_absent() {
    if let Some(carrier) = shimmed(Shim::NoCreateWritable).await {
        assert_eq!(carrier, Some((DatagramCarrier::Link, 0)));
    }
}

/// Control: have the pre-connect probe send datagrams smaller than the budget, and the path that
/// drops full-size ones passes it.
#[wasm_bindgen_test]
async fn a_path_that_drops_full_size_datagrams_fails_the_probe() {
    if let Some(carrier) = shimmed(Shim::DropFullSize).await {
        assert_ne!(carrier.map(|c| c.0), Some(DatagramCarrier::Link));
    }
}
