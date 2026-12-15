//! A peer that disconnected, and then declines every redial, stays disconnected
//! -- including when both sessions live on the same internal service.
//!
//! Seen live (the UI's "Pause connection", two accounts on one agent): lara
//! disconnected max and declined his redials, yet ~18 s later max was "Online",
//! his console said "Already connected to peer <lara>", and messages flowed
//! both ways.
//!
//! The obvious suspect was a one-sided disconnect. It is not: both orientations
//! below show the drop reaching the other session (it is told, and its send is
//! refused). What reconnects them is the REDIAL. Declining a PeerConnect sends
//! a PostConnect carrying `Decline`, and the SDK recorded every outgoing
//! PostConnect -- the refusal included -- in `outgoing_peer_connect_attempts`,
//! an entry only a created channel consumes. On the next redial the SDK's
//! client-side simultaneous-connect rule read that leftover as "we are both
//! dialling", and the lower CID auto-accepted at protocol level without asking
//! its kernel: `PeerConnectSuccess` on redial 1, with the acceptor never asked.
//!
//! Fixed in Citadel-Protocol (fix/a-decline-is-not-an-outgoing-attempt). Against
//! the SDK this repository currently locks, the redial loop below FAILS; it
//! passes once the lock includes that fix.

#[cfg(test)]
mod tests {
    use crate::common::agent_ilm::{answered, pause};
    use crate::common::group::recv_until;
    use crate::common::{setup_log, two_sessions_on_one_service};
    use citadel_internal_service_types::{
        DisconnectNotification, InternalServiceRequest, InternalServiceResponse, MessageSendFailure,
    };
    use citadel_sdk::logging::info;
    use citadel_sdk::prelude::*;
    use std::error::Error;
    use std::time::Duration;
    use uuid::Uuid;

    /// A dialled B, and A disconnects.
    #[tokio::test]
    async fn the_initiators_disconnect_reaches_the_acceptor() -> Result<(), Box<dyn Error>> {
        disconnect_reaches_the_other_session("pause-i", true).await
    }

    /// B dialled A, and A -- the side that accepted -- disconnects. The live case:
    /// the higher CID initiates, and the lower one pressed Pause.
    #[tokio::test]
    async fn the_acceptors_disconnect_reaches_the_initiator() -> Result<(), Box<dyn Error>> {
        disconnect_reaches_the_other_session("pause-a", false).await
    }

    async fn disconnect_reaches_the_other_session(
        tag: &str,
        a_dials: bool,
    ) -> Result<(), Box<dyn Error>> {
        setup_log();
        let ((mut tx_a, mut rx_a, cid_a), (mut tx_b, mut rx_b, cid_b)) =
            two_sessions_on_one_service(tag).await?;

        crate::common::register_p2p(
            &mut tx_a,
            &mut rx_a,
            cid_a,
            &mut tx_b,
            &mut rx_b,
            cid_b,
            citadel_sdk::prelude::default_session_security_settings(),
            None::<PreSharedKey>,
        )
        .await?;
        if a_dials {
            crate::common::connect_p2p(
                &mut tx_a,
                &mut rx_a,
                cid_a,
                &mut tx_b,
                &mut rx_b,
                cid_b,
                citadel_sdk::prelude::default_session_security_settings(),
                None::<PreSharedKey>,
            )
            .await?;
        } else {
            crate::common::connect_p2p(
                &mut tx_b,
                &mut rx_b,
                cid_b,
                &mut tx_a,
                &mut rx_a,
                cid_a,
                citadel_sdk::prelude::default_session_security_settings(),
                None::<PreSharedKey>,
            )
            .await?;
        }

        let request_id: Uuid = Uuid::new_v4();
        tx_a.send(InternalServiceRequest::PeerDisconnect {
            request_id,
            cid: cid_a,
            peer_cid: cid_b,
        })?;
        recv_until(&mut rx_a, "A's own disconnect answered", |r| {
            matches!(r, InternalServiceResponse::DisconnectNotification(n) if n.request_id == Some(request_id))
        })
        .await;

        // B is told, about ITS session: cid is B, peer_cid is A.
        let told: InternalServiceResponse =
            recv_until(&mut rx_b, "B hears that A disconnected", |r| {
                matches!(r, InternalServiceResponse::DisconnectNotification(n) if n.peer_cid == Some(cid_a))
            })
            .await;
        match told {
            InternalServiceResponse::DisconnectNotification(DisconnectNotification {
                cid,
                peer_cid,
                ..
            }) => {
                assert_eq!(cid, cid_b, "addressed to B's session");
                assert_eq!(peer_cid, Some(cid_a), "naming A as the peer that left");
            }
            other => panic!("unexpected {other:?}"),
        }

        let paused = answered(&tx_a, &mut rx_a, pause(cid_a, cid_b)).await;
        assert!(
            matches!(paused, InternalServiceResponse::LocalDBSetKVSuccess(_)),
            "{paused:?}"
        );

        // B's auto-connect redials; A's agent declines every time.
        // Each attempt must fail, and none may find the channel still up.
        for attempt in 0..3 {
            let dial_id: Uuid = Uuid::new_v4();
            tx_b.send(InternalServiceRequest::PeerConnect {
                request_id: dial_id,
                cid: cid_b,
                peer_cid: cid_a,
                udp_mode: Default::default(),
                session_security_settings: citadel_sdk::prelude::default_session_security_settings(
                ),
                peer_session_password: None,
                turn: None,
            })?;
            // A's agent answers each offer; A's window must not have to.
            let dialled: InternalServiceResponse = tokio::time::timeout(Duration::from_secs(60), async {
                loop {
                    tokio::select! {
                        Some(r) = rx_a.recv() => {
                            if let InternalServiceResponse::PeerConnectNotification(n) = &r {
                                assert!(n.answered_by_agent, "redial {attempt}: left to A's window");
                            }
                            info!(target: "citadel", "[test] A got {r:?}");
                        }
                        Some(r) = rx_b.recv() => match &r {
                            InternalServiceResponse::PeerConnectFailure(f) if f.request_id == Some(dial_id) => return r,
                            InternalServiceResponse::PeerConnectSuccess(s) if s.request_id == Some(dial_id) => return r,
                            other => info!(target: "citadel", "[test] B got {other:?}"),
                        }
                    }
                }
            })
            .await
            .expect("B's redial was never answered");
            info!(target: "citadel", "[test] redial {attempt}: B got {dialled:?}");
            tokio::time::sleep(Duration::from_millis(1000 << attempt)).await;
            match dialled {
                InternalServiceResponse::PeerConnectFailure(f) => assert!(
                    !f.message.contains("Already connected"),
                    "redial {attempt}: B still held the channel A dropped: {}",
                    f.message
                ),
                other => panic!("redial {attempt}: a declined dial connected anyway: {other:?}"),
            }
        }

        // And B no longer holds a sink to A: a send is refused, not delivered.
        let send_id: Uuid = Uuid::new_v4();
        tx_b.send(InternalServiceRequest::Message {
            request_id: send_id,
            message: b"while paused".to_vec(),
            cid: cid_b,
            peer_cid: Some(cid_a),
            security_level: SecurityLevel::Standard,
        })?;
        let answer: InternalServiceResponse =
            recv_until(&mut rx_b, "B's send answered", |r| match r {
                InternalServiceResponse::MessageSendFailure(f) => f.request_id == Some(send_id),
                InternalServiceResponse::MessageSendSuccess(s) => s.request_id == Some(send_id),
                _ => false,
            })
            .await;
        assert!(
            matches!(
                answer,
                InternalServiceResponse::MessageSendFailure(MessageSendFailure { .. })
            ),
            "B still had a channel to A after A disconnected: {answer:?}"
        );

        // Nothing from B reaches A.
        let leaked: Result<InternalServiceResponse, tokio::time::error::Elapsed> =
            tokio::time::timeout(Duration::from_secs(3), async {
                loop {
                    let r = rx_a.recv().await.expect("service stream ended");
                    if matches!(r, InternalServiceResponse::MessageNotification(_)) {
                        return r;
                    }
                }
            })
            .await;
        assert!(
            leaked.is_err(),
            "A received B's message after disconnecting: {leaked:?}"
        );

        // Resume: A dials B, and it connects promptly, and a message gets through.
        // Live, after declined redials the resume dial stalled for over a minute
        // and the messages held for Resume sat in the ILM as "not connected".
        let resume_id: Uuid = Uuid::new_v4();
        tx_a.send(InternalServiceRequest::PeerConnect {
            request_id: resume_id,
            cid: cid_a,
            peer_cid: cid_b,
            udp_mode: Default::default(),
            session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
            peer_session_password: None,
            turn: None,
        })?;
        let resumed: InternalServiceResponse = tokio::time::timeout(Duration::from_secs(30), async {
            loop {
                tokio::select! {
                    Some(r) = rx_b.recv() => {
                        if let InternalServiceResponse::PeerConnectNotification(n) = &r {
                            info!(target: "citadel", "[test] resume: B asked, accepting");
                            tx_b.send(InternalServiceRequest::PeerConnectAccept {
                                request_id: Uuid::new_v4(),
                                cid: cid_b,
                                peer_cid: n.peer_cid,
                                accept: true,
                                udp_mode: Default::default(),
                                session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
                                peer_session_password: None,
                                turn: None,
                            }).expect("B's service is up");
                        } else {
                            info!(target: "citadel", "[test] resume: B got {r:?}");
                        }
                    }
                    Some(r) = rx_a.recv() => match &r {
                        InternalServiceResponse::PeerConnectFailure(f) if f.request_id == Some(resume_id) => return r,
                        InternalServiceResponse::PeerConnectSuccess(s) if s.request_id == Some(resume_id) => return r,
                        other => info!(target: "citadel", "[test] resume: A got {other:?}"),
                    }
                }
            }
        })
        .await
        .expect("A's resume dial was not answered within 30 s");
        assert!(
            matches!(resumed, InternalServiceResponse::PeerConnectSuccess(_)),
            "A's resume dial failed: {resumed:?}"
        );
        tx_a.send(InternalServiceRequest::Message {
            request_id: Uuid::new_v4(),
            message: b"after resume".to_vec(),
            cid: cid_a,
            peer_cid: Some(cid_b),
            security_level: SecurityLevel::Standard,
        })?;
        recv_until(&mut rx_b, "B receives A's message after resume", |r| {
            matches!(r, InternalServiceResponse::MessageNotification(n) if n.message.as_slice() == b"after resume".as_slice())
        })
        .await;
        Ok(())
    }
}
