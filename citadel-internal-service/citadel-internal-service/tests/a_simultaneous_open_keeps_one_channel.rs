//! Two accounts on one agent, already contacts, open their chat at the same instant: each window
//! dials, and each accepts the other's offer as it arrives (what auto-accepted contacts do). The
//! crossing must leave exactly one working channel, carrying messages both ways, and keep it.
//!
//! Parent CI on PR #358 (test:reconnect-chat-level) found the opposite: one side refused the
//! duplicate exchange ("Already connected to peer"), the live channel's read stream ended at once,
//! and both sides' ILM reported "0 connected peers" for the rest of the run.

#[cfg(test)]
mod tests {
    use crate::common::turn_harness::{message_one_way, next_matching};
    use crate::common::{
        register_p2p, server_info_skip_cert_verification, setup_log,
        two_sessions_on_one_service_reaching, PeerHandle,
    };
    use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
    use citadel_sdk::prelude::*;
    use std::error::Error;
    use std::time::Duration;
    use uuid::Uuid;

    /// How long a channel must stay up after the crossing, before the messages are sent: the
    /// lost channel of #358 died within a millisecond of being reported.
    const SETTLE: Duration = Duration::from_millis(500);

    fn dial(cid: u64, peer_cid: u64) -> InternalServiceRequest {
        InternalServiceRequest::PeerConnect {
            request_id: Uuid::new_v4(),
            cid,
            peer_cid,
            udp_mode: UdpMode::Disabled,
            session_security_settings: default_session_security_settings(),
            peer_session_password: None,
            turn: None,
        }
    }

    fn accept(cid: u64, peer_cid: u64) -> InternalServiceRequest {
        InternalServiceRequest::PeerConnectAccept {
            request_id: Uuid::new_v4(),
            cid,
            peer_cid,
            accept: true,
            udp_mode: UdpMode::Disabled,
            session_security_settings: default_session_security_settings(),
            peer_session_password: None,
            turn: None,
        }
    }

    /// The window's side of the crossing: its dial's answer, accepting each offer that reaches it
    /// (unless its agent answered the offer itself).
    async fn window(handle: &mut PeerHandle, peer_cid: u64) -> Result<(), String> {
        let (tx, rx, cid) = handle;
        let cid = *cid;
        next_matching(
            rx,
            "PeerConnectSuccess/Failure",
            |response| match response {
                InternalServiceResponse::PeerConnectNotification(offer)
                    if offer.peer_cid == peer_cid && !offer.answered_by_agent =>
                {
                    tx.send(accept(cid, peer_cid)).unwrap();
                    None
                }
                InternalServiceResponse::PeerConnectSuccess(s) if s.peer_cid == peer_cid => {
                    Some(Ok(()))
                }
                InternalServiceResponse::PeerConnectFailure(f) => Some(Err(f.message.clone())),
                _ => None,
            },
        )
        .await
    }

    /// Two accounts on one agent, registered to each other.
    async fn pair(tag: &str) -> Result<(PeerHandle, PeerHandle), Box<dyn Error>> {
        let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
        tokio::task::spawn(server);
        let (_, mut a, mut b) = two_sessions_on_one_service_reaching(tag, [server_addr; 2]).await?;
        register_p2p(
            &mut a.0,
            &mut a.1,
            a.2,
            &mut b.0,
            &mut b.1,
            b.2,
            default_session_security_settings(),
            None::<PreSharedKey>,
        )
        .await?;
        Ok((a, b))
    }

    /// Both dials answered, the channel kept, and a message each way.
    async fn converged(
        a: &mut PeerHandle,
        b: &mut PeerHandle,
        dials: (Result<(), String>, Result<(), String>),
    ) {
        println!("[simultaneous-open] dials {dials:?}");
        assert!(
            dials.0.is_ok() || dials.1.is_ok(),
            "neither dial connected: {dials:?}"
        );
        tokio::time::sleep(SETTLE).await;
        message_one_way(&a.0, a.2, &mut b.1, b.2).await;
        message_one_way(&b.0, b.2, &mut a.1, a.2).await;
    }

    /// Both windows dial at once.
    #[tokio::test(flavor = "multi_thread")]
    async fn crossed_dials_keep_one_working_channel() -> Result<(), Box<dyn Error>> {
        setup_log();
        let (mut a, mut b) = pair("crossed-dials").await?;
        let (cid_a, cid_b) = (a.2, b.2);
        a.0.send(dial(cid_a, cid_b)).unwrap();
        b.0.send(dial(cid_b, cid_a)).unwrap();
        let dials = tokio::join!(window(&mut a, cid_b), window(&mut b, cid_a));
        converged(&mut a, &mut b, dials).await;
        Ok(())
    }

    /// The order #358 produced: the lower CID dials, the other's agent answers that offer, and
    /// only then does the other dial back, while the first exchange is still under way.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_dial_back_after_the_agents_answer_keeps_one_working_channel(
    ) -> Result<(), Box<dyn Error>> {
        setup_log();
        let (a, b) = pair("dial-back").await?;
        let (mut lower, mut higher) = if a.2 < b.2 { (a, b) } else { (b, a) };
        let (cid_lower, cid_higher) = (lower.2, higher.2);
        lower.0.send(dial(cid_lower, cid_higher)).unwrap();
        let answered = next_matching(&mut higher.1, "PeerConnectNotification", |r| match r {
            InternalServiceResponse::PeerConnectNotification(n) if n.peer_cid == cid_lower => {
                Some(n.answered_by_agent)
            }
            _ => None,
        })
        .await;
        assert!(answered, "the agent left the offer to windows");
        higher.0.send(dial(cid_higher, cid_lower)).unwrap();
        let dials = tokio::join!(
            window(&mut lower, cid_higher),
            window(&mut higher, cid_lower)
        );
        converged(&mut lower, &mut higher, dials).await;
        Ok(())
    }
}
