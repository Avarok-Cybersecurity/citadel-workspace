//! The window that dials a peer hears `PeerConnectSuccess` before any change to that
//! connection's path.
//!
//! citadel-workspace run 49704181162 (macOS): a relay-only pair's upgrade settled on the server
//! relay within milliseconds, and the dialler's agent forwarded that change before its
//! PeerConnect's answer left the request handler. The window got the final path first and then
//! a success still saying "upgrading", which nothing would ever correct. The acceptor's side
//! already sent its success first (responses/peer_channel_created.rs). Here every run: the
//! dialler's answer is held until the path has settled, so a forwarded change has every
//! chance to overtake it.

#[cfg(test)]
mod tests {
    use crate::common::turn_harness::{config, dead_turn_url, unix_now};
    use crate::common::{
        connect_p2p_with_turn, register_p2p, server_info_skip_cert_verification,
        sessions_on_one_configured_service, setup_log,
    };
    use citadel_internal_service::kernel::test_seams::{DialSeam, InProtocol};
    use citadel_internal_service_types::{P2pPathReport, TurnPolicy};
    use citadel_sdk::prelude::*;
    use futures::future::BoxFuture;
    use futures::FutureExt;
    use std::error::Error;
    use std::sync::Arc;
    use std::time::Duration;
    use tokio::sync::watch;

    /// How long a forwarded change is given to reach the window once the path has settled:
    /// orders of magnitude above the milliseconds it took on CI.
    const OVERTAKE: Duration = Duration::from_millis(500);

    /// Holds every dial's answer until its path has stopped upgrading, then for `OVERTAKE`.
    struct HoldAnswer;

    impl DialSeam for HoldAnswer {
        fn before_post(
            &self,
            _cid: u64,
            _peer_cid: u64,
            _in_protocol: InProtocol,
        ) -> BoxFuture<'static, ()> {
            async {}.boxed()
        }

        fn before_answer(
            &self,
            _cid: u64,
            _peer_cid: u64,
            mut path: watch::Receiver<P2pPathStatus>,
        ) -> BoxFuture<'static, ()> {
            async move {
                let settled = path.wait_for(|status| !status.upgrading);
                tokio::time::timeout(Duration::from_secs(20), settled)
                    .await
                    .expect("the path never settled")
                    .expect("the path's cell was dropped");
                tokio::time::sleep(OVERTAKE).await;
            }
            .boxed()
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_dialled_peer_is_reported_before_its_path_changes() -> Result<(), Box<dyn Error>> {
        setup_log();
        let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
        tokio::task::spawn(server);
        let (_, mut sessions) = sessions_on_one_configured_service(
            "held-answer",
            &[server_addr, server_addr],
            |service| service.with_dial_seam(Arc::new(HoldAnswer)),
        )
        .await?;
        let mut b = sessions.remove(1);
        let mut a = sessions.remove(0);
        let settings = default_session_security_settings();
        let (cid_a, cid_b) = (a.2, b.2);
        register_p2p(
            &mut a.0, &mut a.1, cid_a, &mut b.0, &mut b.1, cid_b, settings, None,
        )
        .await?;
        // Expired relay-only TURN: the pair stays on the server relay, and its upgrade settles
        // at once (peer_turn.rs 4b).
        let relay_only = config(
            TurnPolicy::RelayOnly,
            vec![dead_turn_url()],
            "u",
            "p",
            unix_now() - 1,
        );
        // Strict: each side's first answer must be its PeerConnectSuccess.
        let paths = tokio::time::timeout(
            Duration::from_secs(60),
            connect_p2p_with_turn(
                &mut a.0,
                &mut a.1,
                cid_a,
                &mut b.0,
                &mut b.1,
                cid_b,
                settings,
                None,
                UdpMode::Enabled,
                [Some(relay_only.clone()), Some(relay_only)],
            ),
        )
        .await??;
        assert_eq!(paths, [P2pPathReport::ServerRelay; 2]);
        Ok(())
    }
}
