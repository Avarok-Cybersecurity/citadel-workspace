//! A pair seat against the SDK's own minimal relay (`pair_test_relay`): the proof with retries,
//! a partner that never comes, replacement, each close code, the 1,200-byte ceiling, early loss,
//! and a URL that is never printed.

use super::*;
use crate::proto::misc::pair_test_relay::{RelayRules, TestRelay, EDGE_RULES};
use crate::proto::misc::stream_conformance_tests::{run, TEST_TIMINGS};
use crate::proto::misc::udp_internal_interface::DatagramCitadelSocket;
use crate::proto::peer::datagram_pair::lifetime::{edge_close_code, SeatEnded};
use bytes::Bytes;
use futures::{SinkExt, StreamExt};
use std::sync::Arc;

const PATIENCE: Duration = Duration::from_secs(10);

fn client() -> NativeClientConfig {
    NativeClientConfig::new(Arc::new(
        citadel_wire::quic::insecure::rustls_client_config(),
    ))
}

fn seat(relay: &TestRelay, pair: &str, side: u8) -> PairSeat {
    PairSeat::new(&relay.url(pair, side), relay.trust.clone(), TEST_TIMINGS).unwrap()
}

async fn both(relay: &TestRelay, pair: &str) -> (PairDatagrams, PairDatagrams) {
    let cfg = client();
    let (zero, one) = (seat(relay, pair, 0), seat(relay, pair, 1));
    let (a, b) = citadel_io::tokio::join!(open_pair_seat(&zero, &cfg), open_pair_seat(&one, &cfg));
    (a.expect("side 0 proven"), b.expect("side 1 proven"))
}

async fn carries(from: PairDatagrams, to: PairDatagrams, len: usize) {
    let (mut sender, _) = from.into_split();
    let (_, mut receiver) = to.into_split();
    let payload = Bytes::from(vec![7u8; len]);
    for _ in 0..50 {
        sender.send(payload.clone()).await.unwrap();
        let got = citadel_io::time::timeout(Duration::from_millis(100), receiver.next()).await;
        if let Ok(Some(Ok((got, _)))) = got {
            assert_eq!(&got[..], &payload[..]);
            return;
        }
    }
    panic!("a {len}-byte datagram never crossed the pair");
}

#[test]
fn two_seats_prove_and_carry_full_size_datagrams_both_ways() {
    run(async {
        let relay = TestRelay::start(EDGE_RULES);
        let (a, b) = both(&relay, "p1").await;
        assert_eq!(a.max_datagram_len().unwrap(), 1200);
        assert!(
            a.needs_manual_ka(),
            "the edge's idle limit counts relayed datagrams"
        );
        let proved = relay.relayed();
        assert!(proved >= 2, "both proofs crossed the relay");
        carries(a.clone(), b.clone(), 1200).await;
        carries(b, a.clone(), 64).await;
        assert!(relay.relayed() >= proved + 2, "the data crossed the relay");
        let (mut sender, _) = a.into_split();
        let too_large = sender.send(Bytes::from(vec![0u8; 1201])).await;
        assert!(
            too_large.is_err(),
            "the budget is fixed, whatever QUIC could carry"
        );
    })
}

#[test]
fn the_proof_survives_early_loss() {
    run(async {
        let relay = TestRelay::start(RelayRules {
            drop_first: 3,
            ..EDGE_RULES
        });
        both(&relay, "p1").await;
    })
}

#[test]
fn a_relay_that_drops_full_size_datagrams_never_proves() {
    run(async {
        let relay = TestRelay::start(RelayRules {
            ceiling: 1100,
            ..EDGE_RULES
        });
        let cfg = client();
        let (zero, one) = (seat(&relay, "p1", 0), seat(&relay, "p1", 1));
        let (a, b) =
            citadel_io::tokio::join!(open_pair_seat(&zero, &cfg), open_pair_seat(&one, &cfg));
        assert_eq!(a.err(), Some(PairOpenError::Unproven));
        assert_eq!(b.err(), Some(PairOpenError::Unproven));
    })
}

#[test]
fn a_partner_that_never_comes_leaves_the_seat_unproven_and_then_alone() {
    run(async {
        let relay = TestRelay::start(RelayRules {
            wait: Duration::from_secs(2),
            ..EDGE_RULES
        });
        let started = citadel_io::time::Instant::now();
        let alone = open_pair_seat(&seat(&relay, "p1", 0), &client()).await;
        assert_eq!(alone.err(), Some(PairOpenError::Unproven));
        assert!(started.elapsed() >= PAIR_PROOF_DEADLINE_FOR_TESTS);
        let waiting = connect_pair_seat(&seat(&relay, "p2", 0), &client())
            .await
            .unwrap();
        let ended = citadel_io::time::timeout(PATIENCE, waiting.ended()).await;
        assert_eq!(ended.unwrap(), SeatEnded::Alone);
    })
}

const PAIR_PROOF_DEADLINE_FOR_TESTS: Duration =
    crate::proto::peer::datagram_pair::probe::PAIR_PROOF_DEADLINE;

#[test]
fn a_newer_session_on_a_seat_replaces_the_older_which_is_told() {
    run(async {
        let relay = TestRelay::start(EDGE_RULES);
        let (old, b) = both(&relay, "p1").await;
        // The partner's channel runs, which is what answers the renewal's asks.
        let (mut b_send, mut b_recv) = b.into_split();
        let (tx, mut heard) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        citadel_io::tokio::spawn(async move {
            while let Some(Ok((datagram, _))) = b_recv.next().await {
                let _ = tx.send(datagram);
            }
        });
        let new = open_pair_seat(&seat(&relay, "p1", 0), &client())
            .await
            .expect("the renewal proves against the same partner");
        let ended = citadel_io::time::timeout(PATIENCE, old.ended()).await;
        assert_eq!(ended.unwrap(), SeatEnded::Replaced);
        let (mut new_send, mut new_recv) = new.into_split();
        let payload = Bytes::from(vec![9u8; 1200]);
        let mut crossed = (false, false);
        for _ in 0..50 {
            if !crossed.0 {
                new_send.send(payload.clone()).await.unwrap();
            }
            if !crossed.1 {
                b_send.send(payload.clone()).await.unwrap();
            }
            let wait = Duration::from_millis(100);
            crossed.0 |= citadel_io::time::timeout(wait, heard.recv())
                .await
                .is_ok_and(|d| d.is_some());
            crossed.1 |= citadel_io::time::timeout(wait, new_recv.next())
                .await
                .is_ok_and(|d| d.is_some());
            if crossed == (true, true) {
                return;
            }
        }
        panic!("the new session did not carry both ways: {crossed:?}");
    })
}

#[test]
fn each_close_an_edge_sends_is_read_as_its_meaning() {
    run(async {
        for (code, meaning) in [
            (edge_close_code::IDLE, SeatEnded::Idle),
            (edge_close_code::LIFETIME, SeatEnded::Lifetime),
            (edge_close_code::ALONE, SeatEnded::Alone),
        ] {
            let relay = TestRelay::start(EDGE_RULES);
            let (a, _b) = both(&relay, "p1").await;
            relay.close_all(code);
            let ended = citadel_io::time::timeout(PATIENCE, a.ended()).await;
            assert_eq!(ended.unwrap(), meaning, "{code:#x}");
        }
    })
}

#[test]
fn the_seat_url_is_never_printed() {
    let token = "0123456789abcdef0123456789abcdef";
    let url = format!("https://turn1.wt.example/p/{token}");
    let seat = PairSeat::new(&url, WebTransportPathTrust::WebPki, TEST_TIMINGS).unwrap();
    let printed = format!("{seat:?}");
    assert!(!printed.contains(token), "{printed}");
    assert!(printed.contains("turn1.wt.example"), "{printed}");
    let bad = PairSeat::new(
        &format!("ftp://x/p/{token}"),
        WebTransportPathTrust::WebPki,
        TEST_TIMINGS,
    );
    assert_eq!(bad.err(), Some(PairOpenError::BadUrl));
}

#[test]
fn an_unreachable_edge_is_named_without_its_url() {
    run(async {
        let token = "0123456789abcdef0123456789abcdef";
        // Nothing listens on the discard port.
        let url = format!("https://localhost:9/p/{token}");
        let seat = PairSeat::new(
            &url,
            WebTransportPathTrust::CertificateHashes(vec![[0; 32]]),
            TEST_TIMINGS,
        )
        .unwrap();
        match open_pair_seat(&seat, &client()).await {
            Err(PairOpenError::Unreachable(why)) => assert!(!why.contains(token), "{why}"),
            other => panic!("expected unreachable, got {:?}", other.err()),
        }
    })
}
