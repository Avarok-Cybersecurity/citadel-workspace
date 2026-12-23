//! A call after a hang-up starts on the same peer connection, with no new handshake.
//!
//! The SDK offers a connection's UDP channel once, so the halves a call ends with are what the
//! next call starts on. A mutual connect (the browser's shape: one service, both sessions
//! dialling) leaves two offers of the one connection; the call takes one and the other waits
//! beside it. The hang-up used to give the kept offer the place of the live halves, dropping
//! them, and the offer never delivered: every later call waited out `UDP_WAIT` and failed with
//! "no UDP channel", until the peers connected again (CI run 51229872307, a call from a
//! follower tab).

#[cfg(test)]
mod tests {
    use crate::common::media_open::{close_media, open_media_with};
    use crate::common::{setup_log, two_sessions_on_one_service};
    use citadel_sdk::prelude::*;
    use std::error::Error;
    use std::time::Duration;

    /// Generous against loopback, where an open on parked halves takes microseconds; the bug's
    /// failure is an answer, not a stall, so this only bounds a hang.
    const ANSWER_WITHIN: Duration = Duration::from_secs(30);

    #[tokio::test]
    async fn a_call_after_a_hang_up_starts_on_the_same_connection() -> Result<(), Box<dyn Error>> {
        setup_log();
        let ((mut tx0, mut rx0, cid0), (mut tx1, mut rx1, cid1)) =
            two_sessions_on_one_service("again").await?;
        crate::common::register_p2p(
            &mut tx0,
            &mut rx0,
            cid0,
            &mut tx1,
            &mut rx1,
            cid1,
            default_session_security_settings(),
            None::<PreSharedKey>,
        )
        .await?;
        crate::common::connect_p2p_with_udp(
            &mut tx0,
            &mut rx0,
            cid0,
            &mut tx1,
            &mut rx1,
            cid1,
            default_session_security_settings(),
            None::<PreSharedKey>,
            UdpMode::Enabled,
        )
        .await?;

        for call in 1..=3 {
            let opened = open_media_with(&tx0, &mut rx0, cid0, cid1, None, ANSWER_WITHIN).await;
            let opened = opened
                .result
                .unwrap_or_else(|failed| panic!("call {call} did not start: {}", failed.message));
            assert_eq!(
                opened.peer_cid, cid1,
                "call {call} opened against the wrong peer"
            );
            let closed = close_media(&tx0, &mut rx0, cid0, cid1, ANSWER_WITHIN).await;
            assert_eq!(
                closed.peer_cid, cid1,
                "call {call} closed the wrong peer's session"
            );
        }
        Ok(())
    }
}
