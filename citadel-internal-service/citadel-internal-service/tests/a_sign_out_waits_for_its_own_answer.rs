//! Signing out and straight back in, right after a peer signed out.
//!
//! A peer's sign-out reaches this session's stream as a `DisconnectNotification` naming the
//! peer. A sign-out that took the first notification as its own answer signed back in while its
//! own session was still closing, and the SDK refused the Connect ("Session for CID … already
//! exists"): group_membership_after_reconnect failed that way in the merge queue for #442.
//! The agent answers a `Disconnect` only once the SDK has released the session; the answer is
//! the notification for this session (no peer) carrying the request's id.

#[cfg(test)]
mod tests {
    use crate::common::group::peered;
    use crate::common::group_rejoin::{is_sign_out_answer, sign_in_again, sign_out};
    use crate::common::{
        server_info_skip_cert_verification, sessions_on_one_service_reaching, setup_log,
    };
    use citadel_internal_service_types::{
        DisconnectFailure, DisconnectNotification, InternalServiceResponse,
    };
    use citadel_sdk::prelude::StackedRatchet;
    use std::error::Error;
    use std::time::Duration;
    use tokio::sync::mpsc::UnboundedReceiver;
    use uuid::Uuid;

    /// Each round is a fresh pair: the peer's notification only arrives while the two are
    /// linked, and that is the case that misled the sign-out.
    const ROUNDS: usize = 3;
    /// Long enough for an answer still in flight: the agent answers within milliseconds of the
    /// SDK releasing the session, and the sign-in after it has already taken longer.
    const LATE_ANSWER: Duration = Duration::from_secs(2);

    fn notification(
        cid: u64,
        peer_cid: Option<u64>,
        request_id: Option<Uuid>,
    ) -> InternalServiceResponse {
        InternalServiceResponse::DisconnectNotification(DisconnectNotification {
            cid,
            peer_cid,
            request_id,
            ended_locally: None,
        })
    }

    /// Whether this session's own sign-out answer arrives on `rx` within `LATE_ANSWER`.
    async fn unread_own_answer(
        rx: &mut UnboundedReceiver<InternalServiceResponse>,
        cid: u64,
    ) -> bool {
        tokio::time::timeout(LATE_ANSWER, async {
            while let Some(r) = rx.recv().await {
                if let InternalServiceResponse::DisconnectNotification(n) = &r {
                    if n.cid == cid && n.peer_cid.is_none() {
                        return true;
                    }
                }
            }
            false
        })
        .await
        .unwrap_or(false)
    }

    #[test]
    fn only_this_sessions_own_answer_ends_a_sign_out() {
        let (cid, peer, asked) = (7, 9, Uuid::new_v4());
        assert!(is_sign_out_answer(
            &notification(cid, None, Some(asked)),
            cid,
            asked
        ));
        assert!(
            !is_sign_out_answer(&notification(cid, Some(peer), None), cid, asked),
            "a peer's sign-out"
        );
        assert!(
            !is_sign_out_answer(&notification(cid, None, Some(Uuid::new_v4())), cid, asked),
            "another request's"
        );
        assert!(
            !is_sign_out_answer(&notification(peer, None, Some(asked)), cid, asked),
            "another session's"
        );
        let refused = InternalServiceResponse::DisconnectFailure(DisconnectFailure {
            cid,
            message: "refused".into(),
            request_id: Some(asked),
        });
        assert!(is_sign_out_answer(&refused, cid, asked));
    }

    #[tokio::test]
    async fn a_member_signs_back_in_at_once_after_its_peer_and_itself_signed_out(
    ) -> Result<(), Box<dyn Error>> {
        setup_log();
        for round in 0..ROUNDS {
            let tag = format!("signoutanswer{round}");
            let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
            drop(tokio::spawn(server));
            let (service_addr, mut sessions) =
                sessions_on_one_service_reaching(&tag, &[server_addr; 2]).await?;
            let mut member = sessions.remove(1);
            let mut owner = sessions.remove(0);
            peered(&mut owner, &mut member).await?;

            sign_out(&owner.0, &mut owner.1, owner.2).await?;
            sign_out(&member.0, &mut member.1, member.2).await?;
            sign_in_again(
                service_addr,
                server_addr,
                &format!("{tag}.1"),
                b"secret_1",
                member.2,
            )
            .await?;
            // Signing back in can win the race even after a sign-out that returned early, so
            // the sign-out is also held to having read its own answer: none may still be waiting.
            let left = unread_own_answer(&mut member.1, member.2).await;
            assert!(
                !left,
                "round {round}: the sign-out returned before its own answer"
            );
        }
        Ok(())
    }
}
