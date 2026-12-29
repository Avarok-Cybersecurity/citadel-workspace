//! A call between two agents parked on the server relay crosses a datagram pair. Each agent's
//! peer channel offers the pair (kernel/datagram_pair_io), the Leader asks its server for an
//! opening seat on the session's link, the other end asks for its seat at the agreed nonce, both
//! sit down on the relay and prove it, and the SDK hands the connection the pair's channel. The
//! media gate (requests/media/path_gate.rs) lets a call ride it.
//!
//! Without a pair this connection has no datagram path at all:
//! a_call_starts_over_the_relay_when_no_direct_path_forms.rs's
//! `a_call_with_no_path_is_told_so_rather_than_left_pending` is the same pair, told so.
//!
//! The server answers each seat question as the workspace server does, seating the two members
//! of a pair on its two sides; the relay is the SDK's test relay, which keeps the edge's `/p/`
//! contract (the SDK's own end-to-end test holds it to a real edge). The codec is the agent's
//! seam for the workspace protocol (the shipped JSON codec is tested in the agent binary).
//!
//! Controls: give the relay a ceiling below the proof's size (`RelayRules::ceiling`), so no seat
//! proves and no pair comes up; or make `media_rides` ignore the pair, so the call is refused.

#[cfg(test)]
mod tests {
    use crate::common::turn_harness::*;
    use crate::common::{connect_p2p_with_turn, register_p2p, sessions_on_one_configured_service};
    use crate::common::{server_info_reactive_skip_cert_verification, setup_log};
    use citadel_internal_service::kernel::datagram_pairs::{
        DatagramPairCodec, PairSeatGrant, PairSignal,
    };
    use citadel_internal_service_types::{P2pPathReport, PeerTurnConfig, TurnPolicy};
    use citadel_sdk::citadel_negotiation::Hello;
    use citadel_sdk::prelude::*;
    use futures::StreamExt;
    use std::collections::HashMap;
    use std::error::Error;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// The relay the server seats pairs on.
    const RELAY: &str = "turn1";
    const ASK: &str = "seat?";
    const ANSWER: &str = "seat!";
    /// Two agreements and two proofs over loopback, with the driver's retries.
    const UP_WITHIN: Duration = Duration::from_secs(60);

    /// The workspace protocol's seat question and answer, as `|`-separated fields.
    struct Fields;

    impl DatagramPairCodec for Fields {
        fn seat_query(
            &self,
            tag: u64,
            peer: &str,
            nonce: &str,
            relay_id: Option<&str>,
        ) -> Result<Vec<u8>, String> {
            let relay = relay_id.unwrap_or("");
            Ok(format!("{ASK}|{tag}|{peer}|{nonce}|{relay}").into_bytes())
        }

        fn classify(&self, frame: &[u8]) -> PairSignal {
            let text = String::from_utf8_lossy(frame);
            let mut fields = text.split('|');
            if fields.next() != Some(ANSWER) {
                return PairSignal::Unrelated;
            }
            let Some(Ok(tag)) = fields.next().map(str::parse) else {
                return PairSignal::Unrelated;
            };
            let grant = fields.next().map(|url| PairSeatGrant {
                relay_id: RELAY.to_string(),
                url: url.to_string(),
                expires_at: unix_now() + 3_600,
                renew_by: unix_now() + 2_880,
            });
            PairSignal::Answer { tag, grant }
        }
    }

    /// Each pair's members, by nonce, in the order they asked: a member's index is its side.
    type Seated = Arc<Mutex<HashMap<String, Vec<u64>>>>;

    /// The answer to `frame` from session `cid`, if it is a seat question.
    fn answer(seated: &Seated, relay: &TestRelay, cid: u64, frame: &[u8]) -> Option<String> {
        let text = String::from_utf8_lossy(frame);
        let fields: Vec<&str> = text.split('|').collect();
        let [ASK, tag, _peer, nonce, relay_id] = fields[..] else {
            return None;
        };
        if !relay_id.is_empty() && relay_id != RELAY {
            return Some(format!("{ANSWER}|{tag}"));
        }
        let mut seated = seated.lock().unwrap();
        let members = seated.entry(nonce.to_string()).or_default();
        if !members.contains(&cid) {
            members.push(cid);
        }
        let side = members.iter().position(|m| *m == cid)?;
        let side = u8::try_from(side).ok().filter(|s| *s < 2)?;
        Some(format!("{ANSWER}|{tag}|{}", relay.url(nonce, side)))
    }

    fn dead_relay() -> PeerTurnConfig {
        config(
            TurnPolicy::RelayOnly,
            vec![dead_turn_url()],
            "u",
            "p",
            unix_now() + 3_600,
        )
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_relayed_call_crosses_a_datagram_pair() -> Result<(), Box<dyn Error>> {
        setup_log();
        let relay = Arc::new(TestRelay::start(EDGE_RULES));
        let seated: Seated = Arc::default();
        let at = relay.clone();
        let (server, server_addr) =
            server_info_reactive_skip_cert_verification::<_, _, StackedRatchet>(
                move |mut connection| {
                    let (relay, seated) = (at.clone(), seated.clone());
                    async move {
                        let cid = connection.cid;
                        let mut channel = connection.take_channel().expect("a channel");
                        let hello = Hello::new(*citadel_proto::constants::PROTOCOL_VERSION, vec![]);
                        let _lane = channel.open_negotiation(hello)?;
                        let (mut tx, mut rx) = channel.split();
                        while let Some(frame) = rx.next().await {
                            if let Some(reply) = answer(&seated, &relay, cid, frame.as_ref()) {
                                tx.send(reply.into_bytes()).await?;
                            }
                        }
                        Ok(())
                    }
                },
                |_| {},
            );
        tokio::task::spawn(server);

        let service = Arc::new(citadel_io::Mutex::new(None));
        let slot = service.clone();
        let trust = relay.trust.clone();
        let (_, mut sessions) = sessions_on_one_configured_service(
            "pair",
            &[server_addr, server_addr],
            move |configured| {
                let configured = configured.with_datagram_pairs(Box::new(Fields), trust);
                *slot.lock() = Some(configured.clone());
                configured
            },
        )
        .await?;
        let service = service.lock().clone().expect("the service");
        let mut b = sessions.remove(1);
        let mut a = sessions.remove(0);
        let (cid_a, cid_b) = (a.2, b.2);
        let settings = default_session_security_settings();
        register_p2p(
            &mut a.0, &mut a.1, cid_a, &mut b.0, &mut b.1, cid_b, settings, None,
        )
        .await?;
        let paths = connect_p2p_with_turn(
            &mut a.0,
            &mut a.1,
            cid_a,
            &mut b.0,
            &mut b.1,
            cid_b,
            settings,
            None,
            UdpMode::Enabled,
            [Some(dead_relay()), Some(dead_relay())],
        )
        .await?;
        assert_eq!(
            paths,
            [P2pPathReport::ServerRelay, P2pPathReport::ServerRelay]
        );

        // Both ends hold a proven seat, handed to the connection.
        let both_up = async {
            while !service.pair_up_of(cid_a, cid_b) || !service.pair_up_of(cid_b, cid_a) {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        };
        tokio::time::timeout(UP_WITHIN, both_up)
            .await
            .map_err(|_| "no datagram pair came up")?;

        // A call opens with a datagram path, and its frames cross the relay.
        open_media(&a.0, &mut a.1, cid_a, cid_b).await;
        open_media(&b.0, &mut b.1, cid_b, cid_a).await;
        let before = relay.relayed();
        a_frame_crosses(&a.0, cid_a, &mut b.1, cid_b).await;
        assert!(
            relay.relayed() > before,
            "the frame did not cross the relay"
        );
        Ok(())
    }
}
