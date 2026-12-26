//! A call between two devices with no direct path between them starts over a relay they both
//! reach, and a call with no path at all is told so instead of "still looking" for ever.
//!
//! Field report: one side on a corporate VPN, which blocks hole punching. The window logged its
//! media open refused `PathPending` some seventy times and the call never connected. Three
//! defects made that:
//!
//! - A connection's relay credentials are the ones its dial carried, and expire within the hour.
//!   The attempt a call woke reused them, so it offered no usable relay; the call's own (fresh)
//!   servers never reached it. Now each MediaOpen carries the window's servers, and every later
//!   attempt takes credentials that outlive its own.
//! - Each open re-armed a parked connection, so the answer stayed `PathPending` for as long as the
//!   window kept asking. Now a connection is woken once; after its attempt fails the call is told
//!   there is no path.
//! - On a server whose policy lets the relay carry media, a relayed connection passed the gate,
//!   woke nothing and failed five seconds later waiting for a datagram channel only a P2P path has.
//!
//! The pair here is relay-only (it never punches directly, as behind such a VPN), dialled with a
//! TURN server nobody answers, so it parks on the server relay. The coturn case needs
//! `turnserver` on PATH and is ignored by default, like `peer_turn`'s:
//! `cargo nextest run -p citadel-internal-service --features websockets --test integration
//! -E 'test(a_call_starts_over_the_relay)' --run-ignored all`.

#[cfg(test)]
mod tests {
    use crate::common::coturn::{Coturn, PASSWORD, USER};
    use crate::common::media_open::open_media_with;
    use crate::common::turn_harness::*;
    use crate::common::{connect_p2p_with_turn, setup_log, PeerReturnHandle};
    use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
    use citadel_internal_service_types::{MediaRefusal, P2pPathReport, PeerTurnConfig, TurnPolicy};
    use citadel_sdk::prelude::{default_session_security_settings, UdpMode};
    use std::error::Error;
    use std::time::Duration;
    use uuid::Uuid;

    /// A woken attempt, its retries and their rendezvous; inside the suite's 180 s test limit.
    const SETTLE: Duration = Duration::from_secs(120);

    fn dead_relay() -> PeerTurnConfig {
        config(
            TurnPolicy::RelayOnly,
            vec![dead_turn_url()],
            USER,
            PASSWORD,
            unix_now() + 3_600,
        )
    }

    /// Two agents connected relay-only through a TURN server nobody answers: parked on the
    /// server relay. The answering agent offers the relay its window last gave, none here.
    async fn parked_pair() -> Result<Vec<PeerReturnHandle>, Box<dyn Error>> {
        let mut agents = two_registered_agents().await?;
        let paths = connect(&mut agents, [Some(dead_relay()), Some(dead_relay())]).await?;
        assert_eq!(
            paths,
            [P2pPathReport::ServerRelay, P2pPathReport::ServerRelay]
        );
        Ok(agents)
    }

    /// As `parked_pair`, with both sides' key exchange offering the dead relay, as a pair whose
    /// windows had both dialled does: A dials first, B hangs up and dials back, and A's agent
    /// answers with the relay A's window gave.
    async fn parked_relay_pair() -> Result<Vec<PeerReturnHandle>, Box<dyn Error>> {
        let mut agents = parked_pair().await?;
        let (a, b) = agents.split_at_mut(1);
        let ((tx_a, rx_a, cid_a), (tx_b, rx_b, cid_b)) = (&mut a[0], &mut b[0]);
        let request_id = Uuid::new_v4();
        tx_b.send(InternalServiceRequest::PeerDisconnect {
            request_id,
            cid: *cid_b,
            peer_cid: *cid_a,
        })?;
        let hung_up = |r: InternalServiceResponse| match r {
            InternalServiceResponse::DisconnectNotification(n) => Some(n),
            _ => None,
        };
        next_matching(rx_b, "B's hang-up answered", |r| {
            hung_up(r).filter(|n| n.request_id == Some(request_id))
        })
        .await;
        let a_cid_b = *cid_b;
        next_matching(rx_a, "A told B hung up", |r| {
            hung_up(r).filter(|n| n.peer_cid == Some(a_cid_b))
        })
        .await;
        let paths = tokio::time::timeout(
            Duration::from_secs(60),
            connect_p2p_with_turn(
                tx_b,
                rx_b,
                *cid_b,
                tx_a,
                rx_a,
                *cid_a,
                default_session_security_settings(),
                None,
                UdpMode::Enabled,
                [Some(dead_relay()), Some(dead_relay())],
            ),
        )
        .await??;
        assert_eq!(
            paths,
            [P2pPathReport::ServerRelay, P2pPathReport::ServerRelay]
        );
        Ok(agents)
    }

    #[ignore = "needs coturn (turnserver) on PATH"]
    #[tokio::test(flavor = "multi_thread")]
    async fn a_call_starts_over_the_relay_when_no_direct_path_forms() -> Result<(), Box<dyn Error>>
    {
        setup_log();
        let coturn = Coturn::start();
        let fresh = config(
            TurnPolicy::RelayOnly,
            vec![coturn.url("udp")],
            USER,
            PASSWORD,
            // Minted after the dial's, so it expires after them.
            unix_now() + 7_200,
        );
        let mut agents = parked_relay_pair().await?;
        let (a, b) = agents.split_at_mut(1);
        let ((tx_a, rx_a, cid_a), (tx_b, rx_b, cid_b)) = (&mut a[0], &mut b[0]);
        // Both windows open, as both ends of a call do, each with its current relay servers.
        let (opened_b, opened_a) = tokio::join!(
            open_media_with(tx_b, rx_b, *cid_b, *cid_a, Some(fresh.clone()), SETTLE),
            open_media_with(tx_a, rx_a, *cid_a, *cid_b, Some(fresh), SETTLE),
        );
        for (who, asked) in [("A", opened_a), ("B", opened_b)] {
            let opened = asked.result.map_err(|f| {
                format!("{who}'s call never started: {:?} {}", f.refusal, f.message)
            })?;
            assert!(opened.unreliable, "{who}'s call has no datagram path");
        }
        a_frame_crosses(tx_a, *cid_a, rx_b, *cid_b).await;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_call_with_no_path_is_told_so_rather_than_left_pending() -> Result<(), Box<dyn Error>>
    {
        setup_log();
        let mut agents = parked_pair().await?;
        let (a, b) = agents.split_at_mut(1);
        let ((tx_a, rx_a, cid_a), (_, _, cid_b)) = (&mut a[0], &mut b[0]);
        let asked = open_media_with(tx_a, rx_a, *cid_a, *cid_b, None, SETTLE).await;
        let failed = match asked.result {
            Ok(_) => return Err("a call opened with no path to carry it".into()),
            Err(failed) => failed,
        };
        assert_ne!(
            failed.refusal,
            Some(MediaRefusal::PathPending),
            "still pending after {} asks over {SETTLE:?}",
            asked.asks
        );
        assert!(
            failed.message.contains("VPN or firewall"),
            "not the no-path reason: {}",
            failed.message
        );
        Ok(())
    }
}
