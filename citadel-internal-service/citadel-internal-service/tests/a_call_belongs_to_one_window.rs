//! A call's media belongs to one window of a session, and each end can say which connection it
//! is on.
//!
//! Two windows attached to one session (the installed app and a browser tab) share its media
//! session with a peer: there is one per peer. The second window's open used to take it without
//! a word to either, and the call in the first went silent both ways while messages still
//! arrived. Here the second window is refused by name, takes the call only when it says so, and
//! the window it took it from is told.
//!
//! And the two ends of a call name the same connection in what their opens return: the one
//! value both agents share, which is what lets their windows notice a call opened on two
//! different channels (docs/plans/connection-identity-2-invariants.md, A2 and A3).

#[cfg(test)]
mod tests {
    use crate::common::group::recv_until;
    use crate::common::media_open::open_media_as;
    use crate::common::multi_window::{attach, open_window, password, Window, ALICE_PASSWORD};
    use citadel_internal_service_types::{
        InternalServiceRequest, InternalServiceResponse, MediaCloseReason, MediaRefusal,
        MediaSessionFailed, MediaSessionOpened,
    };
    use citadel_sdk::prelude::*;
    use std::error::Error;
    use std::time::Duration;
    use uuid::Uuid;

    const WITHIN: Duration = Duration::from_secs(30);

    async fn open(
        window: &mut Window,
        cid: u64,
        peer_cid: u64,
        take_over: bool,
    ) -> Result<MediaSessionOpened, MediaSessionFailed> {
        open_media_as(
            &window.0,
            &mut window.1,
            cid,
            peer_cid,
            None,
            take_over,
            WITHIN,
        )
        .await
        .result
    }

    /// One audio frame from `window`, and the refusal it draws if any does within a moment.
    async fn frame_refused(window: &mut Window, cid: u64, peer_cid: u64) -> Option<MediaRefusal> {
        let request_id = Uuid::new_v4();
        window
            .0
            .send(InternalServiceRequest::MediaSend {
                request_id,
                cid,
                peer_cid,
                track: 0,
                kind: 0,
                timestamp: 0,
                flags: 0,
                payload: vec![1, 2, 3],
                delivery: None,
            })
            .expect("window open");
        let refused = tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                match window.1.recv().await.expect("service stream ended") {
                    InternalServiceResponse::MediaSessionFailed(failed)
                        if failed.request_id == Some(request_id) =>
                    {
                        return failed.refusal
                    }
                    _ => {}
                }
            }
        })
        .await;
        // An accepted frame is not answered at all.
        refused.ok().flatten()
    }

    #[tokio::test]
    async fn a_second_window_takes_a_call_only_when_it_says_so() -> Result<(), Box<dyn Error>> {
        crate::common::setup_log();
        let (addr, mut alice, mut bob) =
            crate::common::two_sessions_on_one_service_at("onewindow").await?;
        let (alice_cid, bob_cid) = (alice.2, bob.2);
        let settings = citadel_sdk::prelude::default_session_security_settings();
        crate::common::register_p2p(
            &mut alice.0,
            &mut alice.1,
            alice_cid,
            &mut bob.0,
            &mut bob.1,
            bob_cid,
            settings,
            None::<PreSharedKey>,
        )
        .await?;
        crate::common::connect_p2p_with_udp(
            &mut alice.0,
            &mut alice.1,
            alice_cid,
            &mut bob.0,
            &mut bob.1,
            bob_cid,
            settings,
            None::<PreSharedKey>,
            UdpMode::Enabled,
        )
        .await?;
        let mut first: Window = (alice.0, alice.1);
        let mut bobs: Window = (bob.0, bob.1);

        // Both ends open, and name the same connection.
        let here = open(&mut first, alice_cid, bob_cid, false)
            .await
            .expect("the first window's open");
        let there = open(&mut bobs, bob_cid, alice_cid, false)
            .await
            .expect("the peer's open");
        let here = here.binding.expect("an open says what it is bound to");
        let there = there.binding.expect("an open says what it is bound to");
        assert!(here.peer_connection.is_some(), "the connection has no name");
        assert_eq!(
            here.peer_connection, there.peer_connection,
            "the two ends of one call name different connections"
        );

        // A second window of Alice's session.
        let mut second = open_window(addr).await?;
        attach(&mut second, alice_cid, password(ALICE_PASSWORD)).await?;

        // It does not get the call by asking for it, and cannot send into it.
        let refused = open(&mut second, alice_cid, bob_cid, false)
            .await
            .expect_err("a second window took a live call from the first without saying so");
        assert_eq!(refused.refusal, Some(MediaRefusal::OwnedByAnotherWindow));
        assert_eq!(
            frame_refused(&mut second, alice_cid, bob_cid).await,
            Some(MediaRefusal::OwnedByAnotherWindow)
        );
        assert_eq!(
            frame_refused(&mut first, alice_cid, bob_cid).await,
            None,
            "the refused open cost the first window its session"
        );

        // It takes the call over, and the first window is told which session it lost.
        let taken = open(&mut second, alice_cid, bob_cid, true)
            .await
            .expect("the take-over");
        let taken = taken.binding.expect("an open says what it is bound to");
        assert_eq!(taken.peer_connection, here.peer_connection);
        assert!(
            taken.generation > here.generation,
            "the session that replaced another is not a later one"
        );
        let told = recv_until(&mut first.1, "the moved notice", |r| {
            matches!(r, InternalServiceResponse::MediaSessionClosed(_))
        })
        .await;
        let InternalServiceResponse::MediaSessionClosed(told) = told else {
            unreachable!()
        };
        assert_eq!(told.reason, Some(MediaCloseReason::MovedToAnotherWindow));
        assert_eq!(told.binding, Some(here));
        assert_eq!(told.request_id, None);

        // And now it is the first window that cannot send.
        assert_eq!(
            frame_refused(&mut first, alice_cid, bob_cid).await,
            Some(MediaRefusal::OwnedByAnotherWindow)
        );
        assert_eq!(frame_refused(&mut second, alice_cid, bob_cid).await, None);
        Ok(())
    }
}
